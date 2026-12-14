'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMeQuery } from '@/hooks/useMe';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { LEGAL } from '@/lib/legal';
import { homeForRole, isAdminPath, sectionFor } from '@/lib/sections';

const primary = 'w-full min-h-11 rounded-xl bg-[#f7d155] px-4 py-2 font-semibold text-zinc-950 disabled:opacity-60';
const secondary = 'block w-full min-h-11 rounded-xl bg-white/10 px-4 py-3 text-center text-sm font-medium text-white';
const field = 'w-full min-h-11 rounded-xl border border-white/15 bg-surface-primary px-3 text-base text-white';

function Retry({ retry }: { retry: () => void }) {
  return (
    <div role="alert">
      Не удалось загрузить профиль
      <button type="button" className="ml-2 min-h-11 underline" onClick={retry}>Повторить</button>
    </div>
  );
}

function Identity({ accountId }: { accountId: string }) {
  const profile = useQuery({
    queryKey: ['account-profile', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['AccountProfileDto']>('/v1/me', { signal }),
    retry: false,
    gcTime: 0,
  });
  if (profile.isPending) return <p role="status">Загружаем профиль…</p>;
  if (profile.isError) return <Retry retry={() => void profile.refetch()} />;
  const { displayName, email, avatarUrl } = profile.data;
  return (
    <div className="flex items-center gap-4">
      {avatarUrl && <img className="size-16 rounded-full object-cover" src={avatarUrl} alt="" />}
      <div className="min-w-0 break-words">
        <p className="text-lg font-bold text-white">{displayName}</p>
        <p className="text-sm text-zinc-400">{email}</p>
      </div>
    </div>
  );
}

export function ProfileAccount() {
  const session = useMeQuery();
  const client = useQueryClient();
  const router = useRouter();
  const progress = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const guest = session.error instanceof ApiRequestError && session.error.status === 401;
  const me = session.isError ? undefined : session.data;
  const account = me?.account;
  const orgs = account?.organizations ?? [];
  const home = me && homeForRole(me.role);

  async function submit(action: 'login' | 'logout' | 'consent' | 'context', body: unknown) {
    if (progress.current?.open) return;
    progress.current?.showModal();
    setError('');
    try {
      await api.post(`/v1/auth/${action}`, body);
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
      setError(e instanceof ApiRequestError ? e.message : 'Нет связи с сервером. Попробуйте ещё раз.');
    } finally {
      progress.current?.close();
    }
  }

  return (
    <div className="space-y-4 rounded-2xl bg-surface-elevated p-4">
      <dialog ref={progress} onCancel={event => event.preventDefault()} aria-label="Обновление профиля"
        className="rounded-2xl bg-surface-elevated px-6 py-4 text-white backdrop:bg-black/60">
        Подождите…
      </dialog>
      {session.isPending ? <p role="status">Проверяем сессию…</p> : guest ? (
        <form method="post" className="space-y-3" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void submit('login', { login: String(fields.get('login')).trim(), password: fields.get('password') });
        }}>
          <p className="font-semibold text-white">Вход в аккаунт</p>
          <input required name="login" autoComplete="username" autoCapitalize="none" aria-label="Почта или логин"
            placeholder="Почта или логин" className={field} />
          <input required type="password" name="password" autoComplete="current-password" aria-label="Пароль"
            placeholder="Пароль" className={field} />
          <button type="submit" className={primary}>Войти</button>
        </form>
      ) : !me ? <Retry retry={() => void session.refetch()} /> : (
        <>
          {account?.needsConsent ? (
            <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              void submit('consent', { consent: true, consentVersion: LEGAL.version });
            }}>
              <p className="font-semibold">Документы обновились</p>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" required className="mt-1 size-4 shrink-0" />
                <span>Соглашаюсь на обработку персональных данных в соответствии с{' '}
                  <a className="underline" href="/legal/privacy" target="_blank" rel="noopener noreferrer">политикой конфиденциальности</a>
                  {' '}и принимаю{' '}
                  <a className="underline" href="/legal/terms" target="_blank" rel="noopener noreferrer">пользовательское соглашение</a>
                </span>
              </label>
              <button type="submit" className={primary}>Продолжить</button>
            </form>
          ) : (
            <>
              {account && !account.needsContextSelection && <Identity accountId={account.id} />}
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
              {home && me.role === 'org_admin' && !account?.needsContextSelection && (
                <div className="space-y-3">
                  {!account && <p className="break-words font-semibold text-white">Организация {me.orgSlug && `@${me.orgSlug}`}</p>}
                  <Link prefetch={false} href={home} className={`${primary} flex items-center justify-center`}>
                    Студия
                  </Link>
                </div>
              )}
              {home && isAdminPath(home) && (
                <div className="space-y-3">
                  <p className="font-semibold text-white">
                    {me.role === 'superadmin' ? 'Администратор платформы' : 'Менеджер рекламы'}
                  </p>
                  {/* Прокси меняет домен кабинета, поэтому переходом управляет браузер. */}
                  <a href={home} className={secondary}>
                    {me.role === 'superadmin' ? 'Управление организациями' : 'Управление рекламой'}
                  </a>
                  <a href="/login" className="flex min-h-11 items-center justify-center text-sm text-zinc-300 underline">
                    Войти как организация
                  </a>
                </div>
              )}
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
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
