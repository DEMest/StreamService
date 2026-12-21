import { useState } from 'react';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';
import { primary, secondary } from './AccountAccess';
import { useInvitationLink } from './useInvitationLink';

const assignmentsQuery = (accountId: string) => queryOptions({
  queryKey: ['secretary-events', accountId],
  queryFn: ({ signal }) => api.get<ApiSchemas['SecretaryAssignmentsDto']>('/v1/me/secretary-events', { signal }),
  gcTime: 0,
  retry: false,
});

export function SecretaryInvitation({ accountId, signedIn }: { accountId?: string; signedIn: boolean }) {
  const { token, error, setError, notice, setNotice, close } = useInvitationLink('secretaryInvitation');
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const router = useRouter();

  async function accept() {
    if (!token || !accountId || busy) return;
    setBusy(true);
    setError('');
    try {
      const { eventId } = await api.post<ApiSchemas['SecretaryAcceptedDto']>(
        '/v1/me/secretary-invitations/accept', { token },
      );
      close();
      // Принять приглашение можно ещё в черновике, но пульт до публикации закрыт.
      const options = assignmentsQuery(accountId);
      await client.cancelQueries({ queryKey: options.queryKey });
      const assigned = await client.fetchQuery(options).catch(() => undefined);
      const event = assigned?.items.find(item => item.eventId === eventId);
      if (event?.isPublished) router.push(secretaryUrl(eventId));
      else setNotice(event
        ? 'Приглашение принято. Пульт появится в «Моих назначениях» после публикации турнира.'
        : 'Приглашение принято. Проверьте раздел «Мои назначения».');
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Нет связи. Проверьте «Мои назначения» и повторите попытку.');
    } finally {
      setBusy(false);
    }
  }

  if (!token && !error) return notice && accountId ? <p role="status" className="text-sm">{notice}</p> : null;
  return <section className="space-y-2 border-b border-white/10 pb-3 text-sm">
    <h2 className="font-semibold text-white">Приглашение секретаря</h2>
    {token && (accountId ? <>
      <p>Подтвердите, что готовы вести счёт на коврах из письма. Управление перейдёт к вам сразу.</p>
      <button type="button" className={primary} disabled={busy} onClick={() => void accept()}>
        {busy ? 'Проверяем…' : 'Принять приглашение'}
      </button>
    </> : <p>{signedIn
      ? 'Для принятия приглашения нужен личный профиль с подтверждённой почтой получателя.'
      : 'Войдите или создайте аккаунт с почтой получателя. После подтверждения почты вернитесь в эту вкладку.'}</p>)}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <button type="button" className="min-h-11 text-zinc-300 underline" disabled={busy}
      onClick={close}>Закрыть приглашение</button>
  </section>;
}

export function SecretaryAssignments({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  const assignments = useQuery({ ...assignmentsQuery(accountId), enabled: open });
  return <section className="space-y-3">
    <button type="button" className={secondary} aria-expanded={open} onClick={() => setOpen(!open)}>
      Мои назначения
    </button>
    {open && <>
      {assignments.isPending && <p role="status">Загружаем назначения…</p>}
      {assignments.isError && <p role="alert">Не удалось загрузить назначения.{' '}
        <button type="button" className="min-h-11 underline" onClick={() => void assignments.refetch()}>Повторить</button>
      </p>}
      {assignments.isSuccess && (!assignments.data.items.length
        ? <p className="text-sm text-zinc-400">У вас пока нет назначений.</p>
        : assignments.data.items.map(event => <div key={event.eventId} className="space-y-1 break-words text-sm">
          <div className="text-zinc-400">{event.orgName}</div>
          <h3 className="font-medium text-white">{event.title}</h3>
          {event.isPublished ? <>
            <p>{event.venues.map(v => v.name || `Ковёр № ${v.number}`).join(', ')}</p>
            <Link prefetch={false} href={secretaryUrl(event.eventId)} className="inline-flex min-h-11 items-center underline">
              Открыть пульт
            </Link>
          </> : <p className="text-zinc-400">Пульт откроется после публикации турнира.</p>}
        </div>))}
    </>}
  </section>;
}
