'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { organizerUrl } from '@/components/dashboard/secretary/secretary';
import { formatPublicId } from '@/components/InvitationRecipient';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { primary, secondary } from './AccountAccess';

const url = '/v1/me/executor-invitations';
const deadline = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const explain = (error: unknown) => error instanceof ApiRequestError ? error.message : 'Нет связи. Повторите попытку.';
type Assignment = ApiSchemas['StudioExecutorAssignmentDto'];
type Action = { action: 'accept'; body: ApiSchemas['StudioExecutorAcceptDto'] }
  | { action: 'decline' | 'withdraw'; id: string } | { action: 'leave'; assignment: Assignment };

function useResponse(close?: (requested: boolean) => void) {
  const client = useQueryClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function send(input: Action) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let next: string | undefined;
      if (input.action === 'accept') {
        const { id, section } = await api.post<ApiSchemas['StudioExecutorAcceptedDto']>(url + '/accept', input.body);
        close?.(section === 'requested');
        if (section !== 'requested') next = section ? '/dashboard/' + section : organizerUrl(id);
      } else if (input.action === 'leave') {
        const { id, version } = input.assignment;
        await api.delete(`/v1/me/executors/${encodeURIComponent(id)}?version=${version}`);
        setNotice('Вы вышли из роли исполнителя.');
      } else {
        await api.post(`${url}/${encodeURIComponent(input.id)}/${input.action}`);
        setNotice(input.action === 'withdraw' ? 'Заявка отозвана.' : 'Приглашение отклонено.');
      }
      await Promise.all(['me', 'studio-events', 'delegated-streams', 'executor-invitations']
        .map(key => client.invalidateQueries({ queryKey: [key] })));
      if (next) router.push(next);
    } catch (reason) {
      setError(explain(reason));
      if (reason instanceof ApiRequestError) {
        await client.invalidateQueries({ queryKey: [reason.status === 401 ? 'me' : 'executor-invitations'] });
      }
    } finally { setBusy(false); }
  }
  return { busy, send, feedback: <>
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </> };
}

export function ExecutorLink({ token, close }: { token: string; close: (requested: boolean) => void }) {
  const [preview, setPreview] = useState<ApiSchemas['StudioExecutorPreviewDto']>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const { busy, send, feedback } = useResponse(close);
  // Токен не должен попасть в ключ запроса или кэш.
  useEffect(() => {
    if (!token) return;
    let active = true;
    setError('');
    setPreview(undefined);
    api.post<ApiSchemas['StudioExecutorPreviewDto']>(url + '/preview', { token })
      .then(data => { if (active) setPreview(data); }, reason => { if (active) setError(explain(reason)); });
    return () => { active = false; };
  }, [token, attempt]);
  return <>
    {token && (error ? <p role="alert">{error} <button type="button" className="underline" onClick={() => retry(attempt + 1)}>Повторить</button></p>
      : !preview ? <p role="status">Проверяем приглашение…</p> : <>
        <p className="break-words">{preview.orgName} · Исполнитель · до {deadline(preview.expiresAt)}</p>
        <p className="break-words">Ваш аккаунт · {preview.displayName}{preview.publicId && ' · ' + formatPublicId(preview.publicId)}</p>
        <p>{preview.open
          ? 'Организатор увидит ваше имя и ID. Доступ откроется после подтверждения заявки.'
          : 'Проверьте выбранный аккаунт. Список прав доступен в приглашениях личного профиля.'}</p>
        {preview.open && !preview.publicId && <p>ID появится автоматически. После этого откройте ссылку ещё раз.</p>}
        <button type="button" className={primary} disabled={busy || (preview.open && !preview.publicId)}
          onClick={() => void send({ action: 'accept', body: { token, ...(preview.open && { requestAccess: true }) } })}>
          {preview.open ? 'Отправить заявку' : 'Принять приглашение'}
        </button>
      </>)}
    {feedback}
  </>;
}

export function ExecutorInvitations({ accountId }: { accountId: string }) {
  const [open, show] = useState(false);
  const { busy, send, feedback } = useResponse();
  const inbox = useQuery({
    queryKey: ['executor-invitations', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['StudioExecutorInboxDto']>(url, { signal }),
    enabled: open, retry: false, gcTime: 0, refetchInterval: open ? 30_000 : false,
  });
  return <section className="space-y-3 break-words text-sm">
    <button type="button" className={secondary} aria-expanded={open} onClick={() => show(!open)}>Приглашения исполнителя</button>
    {open && <>
      {feedback}
      {inbox.isError ? <p role="alert">Не удалось загрузить приглашения. <button className="underline"
        onClick={() => void inbox.refetch()}>Повторить</button></p> : inbox.isPending
        ? <p role="status">Загружаем приглашения…</p> : <fieldset disabled={busy} className="min-w-0 space-y-3">
          {!inbox.data.invitations.length && <p>Нет ожидающих приглашений.</p>}
          {inbox.data.invitations.map(item => <article key={item.id} className="space-y-2 rounded-xl border border-[var(--line)] p-3">
            <h3 className="font-semibold">{item.orgName} · Исполнитель</h3>
            <p>До {deadline(item.expiresAt)}</p>
            {item.status === 'requested' ? <>
              <p>Заявка ждёт подтверждения организатора.</p>
              <button type="button" className={secondary} onClick={() => void send({ action: 'withdraw', id: item.id })}>Отозвать заявку</button>
            </> : <>
              <p>Ник · {item.nickname}</p>
              {item.events.map(event => <p key={event.id}>Турнир · {event.title || 'Без названия'}
                {event.canAssignSecretaries && ' · можно назначать секретарей'}
                {event.canUseAssistant && ' · разрешён ИИ-помощник'}</p>)}
              {item.streams.map(stream => <p key={stream.id}>Трансляция · {stream.name} · управление и ключи</p>)}
              <button type="button" className={primary} onClick={() => void send({ action: 'accept', body: { invitationId: item.id } })}>Принять</button>
              <button type="button" className={secondary} onClick={() => void send({ action: 'decline', id: item.id })}>Отклонить</button>
            </>}
          </article>)}
          {inbox.data.assignments.map(assignment => <article key={assignment.id}>
            <p>{assignment.orgName} · Исполнитель</p>
            <button type="button" className="min-h-11 underline" onClick={() => {
              if (window.confirm(`Выйти из роли исполнителя в «${assignment.orgName}»? Для возврата потребуется новое приглашение. Назначения на ковры сохранятся.`)) {
                void send({ action: 'leave', assignment });
              }
            }}>Выйти из роли исполнителя</button>
          </article>)}
        </fieldset>}
    </>}
  </section>;
}
