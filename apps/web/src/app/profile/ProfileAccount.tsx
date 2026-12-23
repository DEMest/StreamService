'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { organizerUrl } from '@/components/dashboard/secretary/secretary';
import { FormLoading } from '@/components/FormLoading';
import { studioHref } from '@/components/studioHref';
import { useMeQuery } from '@/hooks/useMe';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { LEGAL } from '@/lib/legal';
import { homeForRole, isAdminPath, organizerSections, panelHref, panelPages, sectionFor } from '@/lib/sections';
import { EventSubscriptions } from './EventSubscriptions';
import { SecretaryAssignments, SecretaryInvitation } from './SecretaryAssignments';
import { AccountAccess, Consent, field, primary, secondary, type Access } from './AccountAccess';
import { useInvitationLink } from './useInvitationLink';

function Retry({ retry }: { retry: () => void }) {
  return (
    <div role="alert">
      Не удалось загрузить профиль
      <button type="button" className="ml-2 min-h-11 underline" onClick={retry}>Повторить</button>
    </div>
  );
}

function Identity({ accountId }: { accountId: string }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photoVersion, setPhotoVersion] = useState(0);
  const profile = useQuery({
    queryKey: ['account-profile', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['AccountProfileDto']>('/v1/me', { signal }),
    retry: false,
    gcTime: 0,
  });
  if (profile.isPending) return <FormLoading rows={1}>Загружаем профиль…</FormLoading>;
  if (profile.isError) return <Retry retry={() => void profile.refetch()} />;
  const { displayName, email, avatarUrl } = profile.data;
  async function save(change: { displayName: string } | { photo: File | null }) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if ('displayName' in change) {
        await api.patch('/v1/me', change);
        setEditing(false);
      } else if (change.photo) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(change.photo.type) || change.photo.size > 2 * 1024 * 1024) {
          setError('Выберите JPEG, PNG или WebP до 2 МБ.');
          return;
        }
        const data = new FormData();
        data.set('file', change.photo);
        await api.putForm('/v1/me/avatar', data);
        // API возвращает один и тот же URL даже при замене фото.
        setPhotoVersion(version => version + 1);
      } else {
        await api.delete('/v1/me/avatar');
      }
      await profile.refetch();
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Не удалось сохранить изменения. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        {avatarUrl && <img key={photoVersion} className="size-16 rounded-full object-cover" src={avatarUrl} alt="" />}
        <div className="min-w-0 break-words">
          <p className="text-lg font-bold">{displayName}</p>
          <p className="text-sm text-zinc-400">{email}</p>
        </div>
      </div>
      {editing ? (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <label className="block text-sm">
            Фото профиля · JPEG, PNG или WebP до 2 МБ
            <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block min-h-11 w-full"
              onChange={event => {
                const photo = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (photo) void save({ photo });
              }} />
          </label>
          {avatarUrl && <button type="button" className={secondary} onClick={() => void save({ photo: null })}>
            Удалить фото
          </button>}
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const name = new FormData(event.currentTarget).get('displayName');
            if (typeof name === 'string' && name.trim()) void save({ displayName: name.trim() });
          }}>
            <input className={field} aria-label="Имя" name="displayName" required maxLength={80}
              pattern=".*\S.*" defaultValue={displayName} />
            <button type="submit" className={primary}>Сохранить имя</button>
          </form>
          <button type="button" className={secondary} onClick={() => { setEditing(false); setError(''); }}>Закрыть</button>
        </fieldset>
      ) : <button type="button" className={secondary} onClick={() => setEditing(true)}>Изменить профиль</button>}
      {busy && <p role="status">Сохраняем…</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  );
}

// После отправки длинная форма сменяется короткой, и ответ может оказаться выше экрана.
function revealResponse(message: HTMLParagraphElement | null) {
  message?.scrollIntoView({ block: 'nearest' });
}

export function ProfileAccount({ panel = false }: { panel?: boolean }) {
  const session = useMeQuery();
  const client = useQueryClient();
  const router = useRouter();
  const progress = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [access, setAccess] = useState<Access>({ action: 'login' });
  const executor = useInvitationLink('executorInvitation');

  function changeAccess(next: Access) {
    setError('');
    setNotice('');
    setAccess(next);
  }

  useEffect(() => {
    function readLink() {
      if (panel) return;
      const params = new URLSearchParams(window.location.hash?.slice(1));
      if (!params.has('verifyEmail') && !params.has('resetPassword')) return;
      // Токен нужен только этой форме. Не оставляем его в истории или в ссылке при копировании.
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      const verify = params.has('verifyEmail');
      const token = params.get(verify ? 'verifyEmail' : 'resetPassword') ?? '';
      if (!/^[A-Za-z0-9_-]{43}$/.test(token) || (verify && params.has('resetPassword'))) {
        changeAccess({ action: 'login' });
        setError('Ссылка повреждена. Откройте её из письма ещё раз.');
        return;
      }
      changeAccess({ action: verify ? 'verify-email' : 'reset-password', token });
    }
    readLink();
    window.addEventListener('hashchange', readLink);
    return () => window.removeEventListener('hashchange', readLink);
  }, [panel]);

  const guest = session.error instanceof ApiRequestError && session.error.status === 401;
  const me = session.isError ? undefined : session.data;
  const account = me?.account;
  const orgs = account?.organizations ?? [];
  const home = me && homeForRole(me.role);
  const studio = studioHref(me);
  const personal = me?.role === 'account' && account && !account.needsContextSelection && !account.needsConsent;

  async function acceptStudioAccess() {
    if (!personal || !executor.token || progress.current?.open) return;
    progress.current?.showModal();
    executor.setError('');
    try {
      const body: ApiSchemas['StudioExecutorAcceptDto'] = { token: executor.token };
      const { id, section } = await api.post<ApiSchemas['StudioExecutorAcceptedDto']>('/v1/me/executor-invitations/accept', body);
      executor.close();
      await Promise.all([
        client.invalidateQueries({ queryKey: ['me'] }),
        client.invalidateQueries({ queryKey: ['studio-events'] }),
      ]);
      router.push(section ? `/dashboard/${section}` : organizerUrl(id));
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401) await session.refetch();
      executor.setError(reason instanceof ApiRequestError ? reason.message : 'Нет связи. Попробуйте ещё раз.');
    } finally {
      progress.current?.close();
    }
  }

  async function submit(action: Access['action'] | 'logout' | 'consent' | 'context', body: unknown) {
    if (progress.current?.open) return;
    progress.current?.showModal();
    setError('');
    setNotice('');
    try {
      await api.post(`/v1/auth/${action}`, body);
      setAccess({ action: 'login' });
      if (action === 'register' || action === 'forgot-password') {
        setNotice(action === 'register'
          ? 'Проверьте почту. Для нового аккаунта ссылка действует 24 часа. Если письмо не пришло, повторите регистрацию через минуту.'
          : 'Если почта подтверждена, на неё придёт ссылка для смены пароля. Она действует 30 минут.');
        return;
      }
      if (action === 'reset-password') setNotice('Пароль изменён. Войдите с новым паролем.');
      if (panel && action === 'logout') {
        window.location.replace('/login');
        return;
      }
      if (sectionFor(window.location.pathname)) {
        window.location.reload();
        return;
      }
      // После смены сессии заново определяем роль. Данные прежнего кабинета
      // и персональные отметки в ленте нельзя переносить между аккаунтами.
      client.removeQueries({ type: 'inactive' });
      await client.resetQueries({ queryKey: ['me'] });
      router.refresh();
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401 && action !== 'login') await session.refetch();
      setError(e instanceof ApiRequestError
        ? action === 'login' && e.status === 401 ? 'Неверная почта, логин или пароль' : e.message
        : 'Нет связи с сервером. Попробуйте ещё раз.');
    } finally {
      progress.current?.close();
    }
  }

  return (
    <div className="profile-account viewer-form space-y-4">
      <dialog ref={progress} onCancel={event => event.preventDefault()} aria-label="Обновление профиля"
        className="rounded-2xl px-6 py-4 backdrop:bg-black/40">
        Подождите…
      </dialog>
      {notice && <p ref={revealResponse} role="status" className="scroll-my-4 text-sm">{notice}</p>}
      {(executor.token || executor.error) && !('token' in access) && (
        <section className="space-y-2 border-b border-[var(--line)] pb-3 text-sm">
          <h2 className="break-words font-semibold">
            Приглашение исполнителя{executor.nickname && ` · ${executor.nickname}`}
          </h2>
          {executor.token && <>
            <p>Вас приглашают в Студию. После принятия откроются выбранные организатором турниры или трансляции. Зрители увидят только организатора.</p>
            {personal ? (
              <button type="button" className={primary} onClick={() => void acceptStudioAccess()}>
                Принять приглашение
              </button>
            ) : guest ? (
              <p>Войдите или создайте аккаунт. После подтверждения почты вернитесь в эту вкладку.</p>
            ) : me && !account?.needsConsent && <p>{account
              ? 'Чтобы принять турнир, выберите «Личный профиль» ниже.'
              : 'Выйдите и войдите в личный аккаунт с подтверждённой почтой.'}</p>}
          </>}
          {executor.error && <p role="alert" className="text-rose-300">{executor.error}</p>}
          <button type="button" className="min-h-11 text-zinc-300 underline" onClick={executor.close}>
            Закрыть приглашение
          </button>
        </section>
      )}
      <SecretaryInvitation signedIn={!!me} accountId={account && !account.needsConsent
        && !('token' in access) ? account.id : undefined} />
      {session.isPending ? <FormLoading rows={5}>Проверяем сессию…</FormLoading> : guest || 'token' in access ? (
        panel ? <a href="/login" className={secondary}>Войти</a>
          : <AccountAccess access={access} submit={submit} change={changeAccess} nickname={executor.nickname} />
      ) : !me ? <Retry retry={() => void session.refetch()} /> : (
        <>
          {account?.needsConsent ? (
            <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              void submit('consent', { consent: true, consentVersion: LEGAL.version });
            }}>
              <p className="font-semibold">Документы обновились</p>
              <Consent />
              <button type="submit" className={primary}>Продолжить</button>
            </form>
          ) : (
            <>
              {account && !account.needsContextSelection && (
                <Identity key={`identity-${account.id}`} accountId={account.id} />
              )}
              {orgs.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-zinc-400">{account?.needsContextSelection ? 'Как войти?' : 'Выбранный профиль'}</p>
                  {[{ id: null, name: 'Личный профиль' }, ...orgs].map(org => {
                    const active = !account?.needsContextSelection && (me.orgId ?? null) === org.id;
                    return (
                      <button key={org.id ?? 'personal'} type="button" disabled={active} aria-pressed={active}
                        className={active ? primary : secondary} onClick={() => void submit('context', { orgId: org.id })}>
                        {org.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {studio && (
                <div className="space-y-3">
                  {!account && <p className="break-words font-semibold">Организация {me.orgSlug && `@${me.orgSlug}`}</p>}
                  <Link prefetch={false} href={studio} className={`${primary} flex items-center justify-center`}>
                    Студия
                  </Link>
                  {me.role === 'org_admin' && organizerSections.filter(link => link.href !== studio).map(link => (
                    <Link key={link.href} prefetch={false} href={link.href} className={secondary}>{link.title}</Link>
                  ))}
                </div>
              )}
              {home && isAdminPath(home) && (
                <div className="space-y-3">
                  <p className="font-semibold">
                    {me.role === 'superadmin' ? 'Администратор платформы' : 'Менеджер рекламы'}
                  </p>
                  {panel && me.role === 'superadmin' && me.staffId && (
                    <p className="text-sm tabular-nums">Служебный ID · {me.staffId.replace(/\d{3}(?=\d)/g, '$& ')}</p>
                  )}
                  {panelPages.filter(({ path }) => sectionFor(path)?.roles.includes(me.role))
                    .map(({ path, label }) => (
                      <a key={path} href={panel ? path : panelHref(path)}
                        className={path === home ? primary + ' flex items-center justify-center' : secondary}>
                        {label}
                      </a>
                    ))}
                </div>
              )}
              {account && <SecretaryAssignments key={`assignments-${account.id}`} accountId={account.id} />}
              {account && !account.needsContextSelection && <EventSubscriptions key={account.id} accountId={account.id} />}
              {me.orgSlug && (
                <Link prefetch={false} href={`/watch/${me.orgSlug}`} className={secondary}>Моя страница</Link>
              )}
            </>
          )}
          <button type="button" className="min-h-11 w-full text-sm text-red-300" onClick={() => void submit('logout', {})}>
            Выйти
          </button>
        </>
      )}
      {error && <p ref={revealResponse} role="alert" className="scroll-my-4 text-sm text-red-300">{error}</p>}
    </div>
  );
}
