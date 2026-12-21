'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { actionsUrl, boardUrl, boutsUrl, latestQuickBout,
  type Action, type Board, type Bout, type Send, type Venue } from './secretary';

type Pending = { venueId: string; boutId: string | null; commandId: string; assignmentVersion?: number };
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
      && (typeof data.boutId === 'string' || data.boutId === null) ? data : null;
  } catch { return null; }
}

function updateVenue(venue: Venue, updated: Bout, created: boolean) {
  // Опрос мог получить новую схватку раньше ответа на POST.
  if (created && !venue.bouts.some(item => item.id === updated.id)) {
    if (venue.bouts.some(item => item.status === 'live')) return venue;
    return { ...venue, bouts: [...venue.bouts, updated] };
  }
  return { ...venue, bouts: venue.bouts.map(item =>
    item.id === updated.id && item.revision <= updated.revision ? updated : item) };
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
  const pendingVenue = pending && board.data?.venues.find(item => item.id === pending.venueId
    && (pending.assignmentVersion === undefined || item.assignmentVersion === pending.assignmentVersion));
  // При быстром старте ID схватки назначает сервер. Если ответ потерялся,
  // сверяем команду по журналу новой пары, даже когда её уже завершили.
  const pendingBout = pending && pendingVenue && (pending.boutId === null
    ? latestQuickBout(pendingVenue)
    : pendingVenue.bouts.find(item => item.id === pending.boutId));
  const check = useQuery({
    queryKey: ['secretary-check', eventId, pending?.commandId, pendingBout?.id],
    enabled: canCheck && !!pendingBout,
    queryFn: async () => {
      if (!pending || !pendingBout) return false;
      const { venueId, commandId } = pending;
      const path = `${actionsUrl(eventId, venueId, pendingBout.id)}?commandId=${encodeURIComponent(commandId)}`;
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
    if (!canCheck || (pendingBout && !check.isSuccess && !denied(check.error))) return;
    writePending(storageKey, null);
    setPending(null);
    if (pendingVenue) {
      setSaved(!!check.data);
      setNotice(check.data ? '' : 'Нет подтверждения. Сверьте схватку и счёт с историей перед повторным вводом.');
    }
  }, [canCheck, pendingVenue, pendingBout, check.isSuccess, check.data, check.error, storageKey]);

  const noConnection = offline || board.isError || board.isPaused;
  const blocked = noConnection || saving || !!pending || !board.data;
  const send: Send = async (venue, command) => {
    if (blocked || sending.current) return;
    const { assignmentVersion } = venue;
    const commandId = 'action' in command ? crypto.randomUUID()
      : 'quickStart' in command ? command.quickStart.commandId : command.participants.commandId;
    const reference = { venueId: venue.id, boutId: command.bout?.id ?? null, assignmentVersion, commandId };
    sending.current = true;
    setSaving(true);
    setSaved(false);
    setNotice('');
    writePending(storageKey, reference);
    try {
      const options = { signal: AbortSignal.timeout(10_000) };
      const url = boutsUrl(eventId, venue.id);
      let updated: Bout;
      if ('quickStart' in command) {
        updated = await api.post<Bout>(url, {
          ...command.quickStart, assignmentVersion,
        } satisfies ApiSchemas['SecretaryQuickStartDto'], options);
      } else if ('participants' in command) {
        updated = await api.put<Bout>(`${url}/${encodeURIComponent(command.bout.id)}/participants`, {
          ...command.participants, assignmentVersion, revision: command.bout.revision,
        } satisfies ApiSchemas['SecretaryParticipantsDto'], options);
      } else {
        const action: Action = { ...command.action, commandId, assignmentVersion, revision: command.bout.revision };
        updated = await api.post<Bout>(actionsUrl(eventId, venue.id, command.bout.id), action, options);
      }
      await client.cancelQueries({ queryKey });
      client.setQueryData<Board | null>(queryKey, current => current && ({
        ...current,
        venues: current.venues.map(item => item.id !== venue.id || item.assignmentVersion !== venue.assignmentVersion
          ? item : updateVenue(item, updated, 'quickStart' in command)),
      }));
      setSaved(true);
      writePending(storageKey, null);
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status < 500 && reason.status !== 408) {
        writePending(storageKey, null);
        if (denied(reason)) client.setQueryData(queryKey, null);
        setNotice(reason.status === 409
          ? 'Состояние изменилось. Проверьте схватку и счёт. При необходимости повторите действие.'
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
  const warning = noConnection || !!pending;
  const status = noConnection ? 'Нет связи' : pending ? 'Нет подтверждения'
    : saving ? 'Сохраняем…' : saved ? 'Сохранено' : 'На связи';
  return { board, noConnection, blocked, send, status, warning, notice };
}
