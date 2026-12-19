'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { homeForRole, isAdminPath, secretarySection } from '@/lib/sections';
import { Header } from '@/components/Header';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';
import { Footer } from '@/components/Footer';
import { Eye, EyeSlash, Warning, Broadcast, VideoCamera, ChatCircle, Archive } from '@phosphor-icons/react';

function LoginHeader() {
  const desktop = useCatalogDesktop(false);
  return desktop ? <div className="hidden lg:block"><Header phone={false} /></div> : null;
}

export function LoginView({ panel, phone }: { panel: 'admin' | 'ads' | null; phone: boolean }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const body: ApiSchemas['LoginDto'] = { login: login.trim(), password };
      if (panel) body.staffOnly = true;
      const res = await api.post<ApiSchemas['SessionDto']>('/v1/auth/login', body);
      const home = homeForRole(res.role);
      if (panel && !isAdminPath(home)) {
        // Пока обновляются реплики API, старая версия может пропустить
        // неподходящую роль. Переход на /dashboard вернул бы сюда же.
        setPassword('');
        setError('Для этого аккаунта откройте профиль на основном сайте.');
        return;
      }
      const next = new URLSearchParams(window.location.search).get('next');
      const desk = !panel && next && secretarySection.exact.test(next) && secretarySection.roles.includes(res.role)
        ? next : undefined;
      const destination = res.account?.needsContextSelection ? '/profile' : home;
      window.location.replace(res.account?.needsConsent ? '/profile' : desk ?? destination);
    } catch (err: unknown) {
      if (panel && err instanceof ApiRequestError && err.status === 401) {
        setPassword('');
        setError('Проверьте служебный логин и пароль. Для входа в Студию откройте профиль организации.');
      } else {
        setError(err instanceof Error ? err.message : 'Неверный логин или пароль');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`min-h-[100dvh] flex flex-col ${!panel && !phone ? 'viewer-page viewer-login' : ''}`}>
      {!panel && !phone && <LoginHeader />}
      <main className="login-content flex-1 flex">
        {/* Left panel — branding */}
        <div className="login-intro hidden lg:flex lg:w-1/2 bg-surface-primary relative overflow-hidden">
          {/* Decorative gradient blobs */}
          <div className="absolute -top-40 -left-40 w-96 h-96 bg-brand/8 rounded-full blur-3xl" />
          <div className="absolute -bottom-32 -right-32 w-80 h-80 bg-brand/5 rounded-full blur-3xl" />

          <div className="relative z-10 flex flex-col justify-between p-12 w-full max-w-lg mx-auto">
            <a href={panel ? '/events' : '/'} className="text-zinc-50 no-underline font-semibold text-xl tracking-tight">
              Liga Live
            </a>

            <div className="space-y-8">
              <div>
                <h1 className="text-4xl font-bold text-zinc-50 tracking-tight leading-[1.1]">
                  Управляйте трансляциями спортивных событий
                </h1>
                <p className="text-zinc-500 mt-4 leading-relaxed max-w-md">
                  Профессиональная платформа для организаций, проводящих спортивные мероприятия. Мультикамерный стриминг, чат и архив записей.
                </p>
              </div>

              <div className="space-y-4">
                {[
                  { icon: VideoCamera, text: 'Мультикамерная трансляция в 4K' },
                  { icon: ChatCircle, text: 'Чат со зрителями в реальном времени' },
                  { icon: Archive, text: 'Автоматический архив всех трансляций' },
                  { icon: Broadcast, text: 'Простая настройка через SRT-протокол' },
                ].map(({ icon: Icon, text }) => (
                  <div key={text} className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-surface-elevated border border-zinc-800/60 flex items-center justify-center shrink-0">
                      <Icon size={18} className="text-brand" weight="duotone" />
                    </div>
                    <span className="text-sm text-zinc-400">{text}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Копирайт уехал в футер: две одинаковые строки на одном экране
                выглядели бы опечаткой. Слот занимает то, что организации здесь
                и правда стоит прочитать. */}
            <p className="text-xs text-zinc-700 leading-relaxed max-w-md">
              Выполняя вход, вы принимаете{' '}
              <Link href="/legal/terms" className="text-zinc-600 hover:text-zinc-400 no-underline transition-colors">
                пользовательское соглашение
              </Link>{' '}
              и{' '}
              <Link href="/legal/privacy" className="text-zinc-600 hover:text-zinc-400 no-underline transition-colors">
                политику конфиденциальности
              </Link>
              .
            </p>
          </div>
        </div>

        {/* Right panel — login form */}
        <div className="login-panel flex-1 flex flex-col bg-surface-elevated lg:bg-surface-card">
          {/* Mobile header */}
          <div className="lg:hidden flex items-center justify-between p-4 border-b border-zinc-800/40">
            <a href={panel ? '/events' : '/'} className="text-zinc-50 no-underline font-semibold text-lg tracking-tight">
              Liga Live
            </a>
          </div>

          <div className="flex-1 flex items-center justify-center px-6 py-12">
            <div className="viewer-form w-full max-w-sm">
              <div className="mb-8">
                <h2 className="text-2xl font-bold text-zinc-50 tracking-tight">
                  {panel === 'admin' ? 'Вход в админку' : panel === 'ads' ? 'Вход в кабинет рекламы' : 'Вход в аккаунт'}
                </h2>
                {panel ? (
                  <>
                    <p className="mt-2 text-sm text-zinc-400">
                      {panel === 'admin' ? 'Для администраторов платформы' : 'Для менеджеров рекламы и администраторов'}
                    </p>
                    <a href="/profile" className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-white/10 px-3 text-sm font-medium text-white">
                      В Студию через профиль
                    </a>
                  </>
                ) : <p className="mt-2 text-sm text-zinc-400">Войдите в Студию организации или личный профиль</p>}
              </div>

              <form onSubmit={handleSubmit} className="flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="login" className="text-xs font-medium text-zinc-400">Логин</label>
                  <input
                    id="login"
                    value={login}
                    onChange={(e) => setLogin(e.target.value)}
                    placeholder={panel ? 'Служебный логин' : 'Почта или логин'}
                    autoComplete="username" autoCapitalize="none"
                    className="px-4 py-3 bg-surface-primary border border-zinc-700 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-brand focus:ring-1 focus:ring-brand/30 outline-none transition-colors"
                    required
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="password" className="text-xs font-medium text-zinc-400">Пароль</label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      autoComplete="current-password"
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Пароль"
                      className="w-full px-4 py-3 pr-11 bg-surface-primary border border-zinc-700 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-brand focus:ring-1 focus:ring-brand/30 outline-none transition-colors"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-600 hover:text-zinc-400 transition-colors bg-transparent border-none cursor-pointer p-1"
                    >
                      {showPassword ? <EyeSlash size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div role="alert" className="flex items-center gap-2 text-sm text-red-400 bg-red-400/5 border border-red-400/10 rounded-lg px-3 py-2.5">
                    <Warning size={16} weight="fill" className="shrink-0" />
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="viewer-primary py-3 bg-brand hover:bg-brand-hover text-white font-semibold rounded-lg transition-all duration-200 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer mt-1"
                >
                  {loading ? 'Вход...' : 'Войти'}
                </button>
              </form>

              {!panel && <p className="text-xs text-zinc-600 mt-6 text-center">
                Нет аккаунта?{' '}
                <a href="/#contact" className="text-brand hover:text-brand-hover no-underline transition-colors">
                  Оставить заявку
                </a>
              </p>}
            </div>
          </div>
        </div>
      </main>
      <Footer variant="compact" />
    </div>
  );
}
