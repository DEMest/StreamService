'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Header } from '@/components/Header';
import { PanelHeader } from '@/components/PanelHeader';
import { Footer } from '@/components/Footer';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { homeForRole, isAdminPath, secretarySection } from '@/lib/sections';
import { enterPanel } from '@/lib/enterPanel';
import { LoginFields, primary } from '../profile/AccountAccess';

export function LoginView({ panel }: { panel: 'admin' | 'ads' | null }) {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
    setError('');
    setLoading(true);
    try {
      const { role, account } = await api.post<ApiSchemas['SessionDto']>('/v1/auth/login', body);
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
    } catch (reason) {
      const password = form.elements.namedItem('password') as HTMLInputElement;
      password.value = '';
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
          {panel ? error && <p className="text-center text-sm"><a href="/profile">Профиль на основном сайте</a></p> : (
            <div className="flex flex-wrap justify-center gap-x-5 text-sm">
              <Link prefetch={false} href="/profile" className="flex min-h-11 items-center">Создать аккаунт</Link>
              <a href="/#contact" className="flex min-h-11 items-center">Оставить заявку</a>
            </div>
          )}
        </div>
      </main>
      <Footer variant="compact" />
    </div>
  );
}
