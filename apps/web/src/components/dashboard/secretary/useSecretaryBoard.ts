'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { actionsUrl, boardUrl, type Action, type Board, type Bout, type Send } from './secretary';

type Pending = { venueId: string; boutId: string; commandId: string };
const denied = (e: unknown) => e instanceof ApiRequestError && [401, 403, 404].includes(e.status);

// Даже после перезагрузки можно проверить запись. Саму команду, фамилии,
// причину исправления и счёт в браузерное хранилище не записываем.
function writePending(key: string, value: Pending | null) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* В приватном режиме сверим команду до ухода со страницы. */ }
}

function readPending(key: string): Pending | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return data && typeof data.commandId === 'string' && typeof data.venueId === 'string'
      && typeof data.boutId === 'string' ? data : null;
  } catch { return null; }
}

export function useSecretaryBoard(eventId: string) {
  const client = useQueryClient();
  const queryKey = ['secretary-board', eventId];
  const storageKey = `secretary-pending:${eventId}`;
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState(false);
  const [offline, setOffline] = useState(false);

  const board = useQuery({
    queryKey,
    queryFn: async () => {
      try {
        return await api.get<Board>(boardUrl(eventId), { signal: AbortSignal.timeout(6_000) });
      } catch (reason) {
        // Недоступное назначение очищаем вместе со снимком. При обрыве
        // связи React Query оставит на экране последний подтверждённый счёт.
        if (denied(reason)) return null;
        throw reason;
      }
    },
    retry: false, gcTime: 0,
    refetchInterval: query => query.state.data === null ? false : 2_000,
  });
  const { refetch } = board;
  useEffect(() => {
    const lost = () => setOffline(true);
    const reconnect = () => { void refetch().then(() => setOffline(false)); };
    if (navigator.onLine === false) lost();
    window.addEventListener('offline', lost);
    window.addEventListener('online', reconnect);
    return () => {
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', reconnect);
    };
  }, [refetch]);

  // Сначала проверяем доступ и актуальную пару. Сверка живёт независимо от
  // опроса ковров, иначе медленный ответ отменялся бы с каждым новым снимком.
  const canCheck = !!pending && !offline && !saving && board.isSuccess;
  const known = pending && board.data?.venues.some(venue => venue.id === pending.venueId
    && venue.bouts.some(bout => bout.id === pending.boutId));
  const check = useQuery({
    queryKey: ['secretary-check', eventId, pending?.commandId],
    enabled: canCheck && !!known,
    queryFn: async () => {
      if (!pending) return false;
      const { venueId, boutId, commandId } = pending;
      const path = `${actionsUrl(eventId, venueId, boutId)}?commandId=${encodeURIComponent(commandId)}`;
      try {
        const history = await api.get<ApiSchemas['SecretaryHistoryDto']>(path, { signal: AbortSignal.timeout(6_000) });
        return history.items.some(item => item.commandId === commandId);
      } finally {
        // Запись могла появиться после снимка. Не разблокируем ввод, пока
        // не сверены актуальные счёт и назначение, в том числе при отзыве.
        await refetch();
      }
    },
    retry: false, gcTime: 0,
    refetchInterval: query => query.state.status === 'error' ? 2_000 : false,
  });
  useEffect(() => {
    if (!canCheck || (known && !check.isSuccess && !denied(check.error))) return;
    writePending(storageKey, null);
    setPending(null);
    if (known) {
      setSaved(!!check.data);
      setNotice(check.data ? '' : 'Нет подтверждения. Сверьте счёт с историей перед повторным вводом.');
    }
  }, [canCheck, known, check.isSuccess, check.data, check.error, storageKey]);

  const noConnection = offline || board.isError || board.isPaused;
  const blocked = noConnection || saving || !!pending || !board.data;
  const send: Send = async (venue, bout, decision) => {
    if (blocked || sending.current) return;
    const commandId = crypto.randomUUID();
    const action: Action = { ...decision, commandId, revision: bout.revision, assignmentVersion: venue.assignmentVersion };
    const reference = { venueId: venue.id, boutId: bout.id, commandId };
    sending.current = true;
    setSaving(true);
    setSaved(false);
    setNotice('');
    writePending(storageKey, reference);
    try {
      const updated = await api.post<Bout>(actionsUrl(eventId, venue.id, bout.id), action,
        { signal: AbortSignal.timeout(10_000) });
      await client.cancelQueries({ queryKey });
      client.setQueryData<Board | null>(queryKey, current => current && ({
        ...current,
        venues: current.venues.map(item => item.id !== venue.id || item.assignmentVersion !== venue.assignmentVersion
          ? item : { ...item, bouts: item.bouts.map(existing =>
            existing.id === updated.id && existing.revision <= updated.revision ? updated : existing) }),
      }));
      setSaved(true);
      writePending(storageKey, null);
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status < 500 && reason.status !== 408) {
        writePending(storageKey, null);
        if (denied(reason)) client.setQueryData(queryKey, null);
        setNotice(reason.status === 409
          ? 'Состояние изменилось. Проверьте обновлённый счёт и повторите действие при необходимости.'
          : reason.message);
      } else {
        // Даже при пустом журнале нельзя заново отправлять нажатие.
        setPending(reference);
      }
      await refetch();
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };
  const status = pending ? 'Нет подтверждения' : saving ? 'Сохраняем…' : saved ? 'Сохранено' : 'На связи';
  return { board, noConnection, blocked, send, status, notice };
}
