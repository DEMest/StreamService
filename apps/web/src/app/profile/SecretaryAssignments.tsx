import { useEffect, useState } from 'react';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { formatPublicId } from '@/components/InvitationRecipient';
import { secretaryUrl } from '@/lib/sections';
import { primary, secondary } from './AccountAccess';
import { useInvitationLink } from './useInvitationLink';

const assignmentsQuery = (accountId: string) => queryOptions({
  queryKey: ['secretary-events', accountId],
  queryFn: ({ signal }) => api.get<ApiSchemas['SecretaryAssignmentsDto']>('/v1/me/secretary-events', { signal }),
  gcTime: 0,
  retry: false,
});

type InvitationProps = { accountId?: string; signedIn: boolean; needsPublicId?: boolean };

export function SecretaryInvitation(props: InvitationProps) {
  return <>
    <SecretaryApplication {...props} />
    <SecretaryEmailInvitation {...props} />
  </>;
}

function SecretaryEmailInvitation({ accountId, signedIn }: InvitationProps) {
  const { token, error, setError, notice, setNotice, close } = useInvitationLink('secretaryInvitation');
  const { data: profile, isError, refetch } = useQuery({
    queryKey: ['account-profile', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['AccountProfileDto']>('/v1/me', { signal }),
    enabled: !!token && !!accountId, gcTime: 0, retry: false,
  });
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const router = useRouter();

  async function accept() {
    if (!token || !accountId || !profile || isError || busy) return;
    setBusy(true);
    setError('');
    try {
      const { eventId } = await api.post<ApiSchemas['SecretaryAcceptedDto']>(
        '/v1/me/secretary-invitations/accept', { token },
      );
      close();
      void client.invalidateQueries({ queryKey: ['secretary-invitations', accountId] });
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
  return <section className="space-y-2 border-b border-[var(--line)] pb-3 text-sm">
    <h2 className="font-semibold">Приглашение секретаря</h2>
    {token && (accountId ? <>
      {isError ? <p role="alert">Не удалось загрузить профиль.{' '}
        <button type="button" className="underline" onClick={() => void refetch()}>Повторить</button>
      </p> : !profile ? <p role="status">Загружаем профиль…</p> : <>
        <p>Ваш аккаунт · {profile.displayName}{profile.publicId && ` · ${formatPublicId(profile.publicId)}`}</p>
        <p>Подтвердите, что готовы вести счёт на коврах из письма. Управление перейдёт к вам сразу.</p>
        <button type="button" className={primary} disabled={busy} onClick={() => void accept()}>
          {busy ? 'Проверяем…' : 'Принять приглашение'}
        </button>
      </>}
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
  const [invites, showInvites] = useState(false);
  const assignments = useQuery({ ...assignmentsQuery(accountId), enabled: open });
  return <section className="space-y-3">
    <button type="button" className={secondary} aria-expanded={invites} onClick={() => showInvites(!invites)}>
      Приглашения секретаря
    </button>
    {invites && <SecretaryInbox accountId={accountId} />}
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
          <h3 className="font-medium">{event.title}</h3>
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

const inboxUrl = '/v1/me/secretary-invitations';
const expires = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

function SecretaryApplication({ accountId, signedIn, needsPublicId }: InvitationProps) {
  const { token, error, setError, notice, setNotice, close } = useInvitationLink('secretaryApplication');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ token: string; accountId: string; data: ApiSchemas['SecretaryPreviewDto'] }>();
  const [attempt, retry] = useState(0);
  const client = useQueryClient();
  const current = preview?.accountId === accountId && preview?.token === token ? preview?.data : null;

  useEffect(() => {
    setPreview(undefined);
    if (!token || !accountId || needsPublicId) return;
    const controller = new AbortController();
    setError('');
    void api.post<ApiSchemas['SecretaryPreviewDto']>(inboxUrl + '/preview', { token }, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setPreview({ token, accountId, data });
      }).catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof ApiRequestError ? reason.message : 'Не удалось проверить ссылку.');
      });
    return () => controller.abort();
  }, [token, accountId, needsPublicId, attempt, setError]);

  async function apply() {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post(inboxUrl + '/apply', { token });
      close();
      setNotice('Заявка секретаря отправлена. Ждёт подтверждения.');
      void client.invalidateQueries({ queryKey: ['secretary-invitations', accountId] });
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Не удалось отправить заявку. Проверьте раздел «Приглашения».');
    } finally {
      setBusy(false);
    }
  }

  if (!token && !error) return notice && accountId ? <p role="status">{notice}</p> : null;
  return <section className="space-y-2 border-b border-[var(--line)] pb-3 text-sm">
    <h2 className="font-semibold">Заявка секретаря</h2>
    {!accountId && token && <p>{signedIn ? 'Подтвердите почту в личном профиле.' : 'Войдите или зарегистрируйтесь и подтвердите почту.'}</p>}
    {accountId && token && needsPublicId && <p>Получите ID в профиле ниже, чтобы организатор мог сверить заявку.</p>}
    {accountId && token && !needsPublicId && !current && !error && <p role="status">Проверяем ссылку…</p>}
    {current && <>
      <p>{current.orgName} · до {expires(current.expiresAt)}</p>
      <p>Организатор увидит ваше имя и ID. Доступ к коврам откроется после подтверждения заявки.</p>
      <p>{current.displayName}{current.publicId && ` · ${formatPublicId(current.publicId)}`}</p>
      <button type="button" className={primary} disabled={busy} onClick={() => void apply()}>Отправить заявку</button>
    </>}
    {error && <p role="alert" className="text-rose-300">{error}
      {accountId && token && !needsPublicId && !current &&
        <button type="button" className="ml-2 underline" onClick={() => retry(attempt + 1)}>Повторить</button>}
    </p>}
    <button type="button" className="min-h-11 underline" disabled={busy} onClick={close}>Закрыть приглашение</button>
  </section>;
}

export function SecretaryInbox({ accountId }: { accountId: string }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inbox = useQuery({
    queryKey: ['secretary-invitations', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['SecretaryInboxDto']>(inboxUrl, { signal }),
    gcTime: 0, retry: false, refetchInterval: 30_000,
  });

  async function respond(id: string, action: 'accept' | 'decline') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.post(`${inboxUrl}/${id}/${action}`);
      if (action === 'accept') {
        setNotice('Приглашение принято. Ковры появятся в «Моих назначениях» после публикации турнира.');
        await client.invalidateQueries({ queryKey: ['secretary-events', accountId] });
      }
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Нет связи. Проверьте приглашения и повторите попытку.');
    } finally {
      await inbox.refetch();
      setBusy(false);
    }
  }

  return <section className="space-y-3 break-words text-sm" aria-label="Приглашения секретаря">
    {inbox.isPending && <p role="status">Загружаем приглашения секретаря…</p>}
    {inbox.isError && <p role="alert">Не удалось загрузить приглашения секретаря.{' '}
      <button type="button" className="min-h-11 underline" onClick={() => void inbox.refetch()}>Повторить</button>
    </p>}
    {inbox.isSuccess && !inbox.data.items.length && !notice && <p>Нет ожидающих приглашений.</p>}
    {inbox.isSuccess && inbox.data.items.map(item => <article key={item.id} className="space-y-2 rounded-xl border border-[var(--line)] p-3">
      <h3 className="font-medium">Секретарь · {item.orgName}</h3>
      <p>{item.displayName}{item.publicId && ` · ${formatPublicId(item.publicId)}`}</p>
      {item.awaitingApproval ? <p>Ждёт подтверждения</p> : <p>{item.title} · Ковры № {item.venueNumbers.join(', ')}</p>}
      <p className="text-zinc-400">До {expires(item.expiresAt)}</p>
      <div className="flex flex-wrap gap-2">
        {!item.awaitingApproval && <button type="button" disabled={busy} className={primary}
          onClick={() => void respond(item.id, 'accept')}>Принять</button>}
        <button type="button" disabled={busy} className={secondary}
          onClick={() => void respond(item.id, 'decline')}>{item.awaitingApproval ? 'Отозвать заявку' : 'Отклонить'}</button>
      </div>
    </article>)}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
