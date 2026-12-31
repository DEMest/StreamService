'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Header } from '@/components/Header';
import { PanelHeader } from '@/components/PanelHeader';
import { Footer } from '@/components/Footer';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { homeForRole, isAdminPath, secretarySection } from '@/lib/sections';
import { enterPanel } from '@/lib/enterPanel';
import { StaffActivation } from './StaffActivation';
import { useSignIn } from '../profile/useSignIn';
import { LoginFields, primary } from '../profile/AccountAccess';

export function LoginView({ panel }: { panel: 'admin' | 'ads' | null }) {
  const [error, setError] = useState('');
  const [activate, setActivate] = useState(false);
  const [activated, setActivated] = useState(false);
  const [loading, setLoading] = useState(false);

  const signIn = useSignIn(async ({ role, account }) => {
    const home = homeForRole(role);
    if (panel) {
      if (!isAdminPath(home)) throw new Error('Для этого аккаунта откройте профиль на основном сайте.');
      // На домене рекламы ingress принимает только ветку /admin/ads.
      if (panel === 'ads' && role === 'superadmin') await enterPanel(home + '/profile');
      else window.location.replace(home + '/profile');
      return;
    }
    const next = new URLSearchParams(window.location.search).get('next');
    const desk = next && secretarySection.exact.test(next) && secretarySection.roles.includes(role);
    const destination = role === 'account' && !account?.needsContextSelection ? home : '/profile';
    window.location.replace(account?.needsConsent ? '/profile' : desk ? next : destination);
  }, !!panel);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const body: ApiSchemas['LoginDto'] = {
      login: String(data.get('login')).trim(),
      password: String(data.get('password')),
      ...(panel && { staffOnly: true }),
    };
    (form.elements.namedItem('password') as HTMLInputElement).value = '';
    setError('');
    setLoading(true);
    try {
      await signIn.start(body);
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401) {
        setError(panel ? 'Проверьте служебный логин и пароль.' : 'Неверная почта, логин или пароль');
      } else {
        setError(reason instanceof Error ? reason.message : 'Не удалось войти. Попробуйте ещё раз.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`viewer-page viewer-login min-h-dvh flex flex-col ${panel ? 'pb-0' : ''}`}>
      {panel ? <PanelHeader /> : <Header />}
      <main className="login-content flex flex-1 items-center justify-center">
        <div className="login-panel profile-account viewer-form w-full max-w-[30rem] space-y-5">
          {activate ? <StaffActivation cancel={() => setActivate(false)} done={() => {
            setActivate(false);
            setActivated(true);
          }} /> : signIn.step ?? <>
            {activated && <p role="status">Почта подтверждена. Войдите с паролем и кодом из письма.</p>}
            <div className="space-y-2">
              <h1 className="profile-form-title">Вход в аккаунт</h1>
              <p className="text-sm text-zinc-400">
                {panel === 'admin' ? 'Для администраторов платформы' : panel === 'ads'
                  ? 'Для менеджеров рекламы и администраторов'
                  : 'Войдите, чтобы открыть профиль и доступные разделы'}
              </p>
            </div>
            <form method="post" className="space-y-4" onSubmit={handleSubmit}>
              <LoginFields staffOnly={!!panel} />
              {error && <p role="alert" className="text-sm">{error}</p>}
              <button type="submit" className={primary} disabled={loading}>{loading ? 'Вход…' : 'Войти'}</button>
            </form>
            {error && <button className="min-h-11 w-full text-sm underline" type="button"
              onClick={() => { setError(''); signIn.lost(); }}>Нет доступа к почте?</button>}
            {panel && !activated && <button type="button" className="min-h-11 w-full text-sm underline"
              onClick={() => { setError(''); setActivate(true); }}>Подтвердить служебную почту</button>}
            {panel ? error && <p className="text-center text-sm"><a href="/profile">Профиль на основном сайте</a></p> : (
              <div className="flex flex-wrap justify-center gap-x-5 text-sm">
                <Link prefetch={false} href="/profile" className="flex min-h-11 items-center">Создать аккаунт</Link>
                <a href="/#contact" className="flex min-h-11 items-center">Оставить заявку</a>
              </div>
            )}
          </>}
        </div>
      </main>
      <Footer variant="compact" />
    </div>
  );
}
