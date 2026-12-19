'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import { homeForRole, isAdminPath } from '@/lib/sections';
import {
  Broadcast, SignIn, SignOut, Monitor, List, X, Buildings, MagnifyingGlass, Megaphone, User, CaretDown,
} from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { FeedbackTrigger } from '@/components/FeedbackButton';
import { FeedbackModal } from '@/components/FeedbackModal';
import { isPhoneBrowser } from '@/lib/phone';
import { useMe } from '@/hooks/useMe';
import { TournamentNavigation } from '@/app/events/TournamentNavigation';
import { studioHref } from './studioHref';

// Разделы шапки загружаются по клику: одновременная предзагрузка ссылок упирается в лимит nginx.
const NAV_LINKS = [
  { href: '/', label: 'Главная' },
  { href: '/events', label: 'Турниры' },
  { href: '/map', label: 'Карта' },
  { href: '/athletes', label: 'Спортсмены' },
  { href: '/streams', label: 'Трансляции' },
  { href: '/archive', label: 'Архив' },
  { href: '/organizations', label: 'Организации' },
];

/**
 * Как подписать главную кнопку шапки. Только подпись и иконка — адрес живёт в
 * общей таблице разделов (`homeForRole`), потому что его же знают middleware и
 * страница входа. Здесь остаётся презентация, и только она.
 *
 * Таблицей, а не тернаркой: с появлением рекламного менеджера ролей стало три,
 * и ветка «все, кто не суперадмин» отправляла бы его в «Студию», откуда
 * middleware тут же развернёт.
 */
const HOME_LABEL: Record<string, { label: string; icon: Icon }> = {
  account: { label: 'Профиль', icon: User },
  superadmin: { label: 'Организации', icon: Buildings },
  ad_manager: { label: 'Реклама', icon: Megaphone },
  org_admin: { label: 'Студия', icon: Broadcast },
};

// Статические страницы отдаются всем устройствам из одного HTML. До гидратации
// оставляем ссылки для поисковиков и не показываем кнопку меню.
const subscribe = () => () => {};

export function Header({ phone }: { phone?: boolean }) {
  const onPhone = useSyncExternalStore(subscribe, () => phone ?? isPhoneBrowser(), () => phone);
  const pathname = usePathname();
  if (onPhone) return (
    <>
      {isAdminPath(pathname) && <SiteHeader compact />}
      <TournamentNavigation fixed />
    </>
  );
  return <SiteHeader compact={onPhone} />;
}

function SiteHeader({ compact }: { compact?: boolean }) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenu = useRef<HTMLDivElement>(null);
  const moreToggle = useRef<HTMLButtonElement>(null);
  const catalog = !isAdminPath(pathname);
  const watch = pathname.startsWith('/watch/');
  const current = !watch ? pathname
    : pathname.endsWith('/archive') ? '/archive'
    : pathname.split('/').length === 3 ? '/organizations' : '/streams';
  const inMore = current === '/organizations' || current === '/faq' || current.startsWith('/legal/');
  // Состояние формы держит именно Header: кнопка в мобильном меню исчезает
  // вместе с меню, и хранить открытость внутри неё нельзя.
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const me = useMe(compact !== undefined);
  const toggle = useRef<HTMLButtonElement>(null);
  // Роль без своего раздела кнопку не получает вовсе: показать её со ссылкой
  // «/» и чужой подписью хуже, чем не показать.
  const home = me ? HOME_LABEL[me.role] : undefined;
  const homeHref = me?.role === 'account' ? '/profile' : me ? homeForRole(me.role) : '/';
  const executorStudio = me?.role === 'account' && studioHref(me);
  const HomeIcon = home?.icon;

  useEffect(() => {
    const menu = moreMenu.current;
    if (!moreOpen || !menu) return;
    // В Safari при нажатии на ссылку blur приходит с relatedTarget=null до click.
    // Нажатия снаружи определяем по их цели, даже если она не получает фокус.
    const closeOutside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [moreOpen]);

  async function handleLogout() {
    await api.post('/v1/auth/logout', {});
    qc.clear();
    router.push('/login');
  }

  function isActive(href: string, page = pathname) {
    return page === href || (href !== '/' && page.startsWith(`${href}/`));
  }

  // У служебных доменов собственные cookies. Выход должен остаться на этом хосте.
  if (compact) {
    return (
      <header className="flex items-center justify-between gap-2 bg-surface-elevated px-4">
        <a href="/events" className="py-3 font-semibold text-white">Liga Live</a>
        <button type="button" className="min-h-11 text-sm" onClick={handleLogout}>Выйти</button>
      </header>
    );
  }

  return (
    <header
      data-catalog-header={catalog || undefined}
      className="bg-surface-elevated border-b border-zinc-800/60 shrink-0 relative z-40
        [&_:focus-visible]:outline [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2
        [&_:focus-visible]:outline-[#f7d155]
        pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setMenuOpen(false);
          setMoreOpen(false);
        }
      }}
      onKeyDown={event => {
        if (moreOpen && event.key === 'Escape') {
          setMoreOpen(false);
          moreToggle.current?.focus();
        }
        if (menuOpen && event.key === 'Escape') {
          setMenuOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-14 flex items-center">
        {/* Logo — left */}
        <Link prefetch={false} href="/" onClick={() => setMenuOpen(false)} className="text-zinc-50 no-underline font-bold text-lg tracking-tight hover:text-white transition-colors shrink-0">
          Liga Live
        </Link>

        {/* Desktop nav — centered */}
        <nav data-site-links aria-label="Основные разделы" className="hidden lg:flex items-center xl:gap-1 flex-1 justify-center">
          {NAV_LINKS.filter(link => !catalog || link.href !== '/organizations').map((link) => (
            <Link
              prefetch={false}
              key={link.href}
              href={link.href}
              aria-current={isActive(link.href, current) ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
              className={`px-2 xl:px-3 py-2 rounded-lg text-sm no-underline transition-colors ${
                isActive(link.href, current)
                  ? 'text-zinc-50 bg-zinc-800/70 font-medium'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
              }`}
            >
              {link.label}
            </Link>
          ))}
          {catalog ? <div ref={moreMenu} className="catalog-nav-more" data-current={inMore || undefined} onBlur={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMoreOpen(false);
          }}>
            <button type="button" ref={moreToggle} aria-expanded={moreOpen} aria-controls={moreOpen ? 'catalog-more-links' : undefined}
              onClick={() => { moreToggle.current?.focus({ preventScroll: true }); setMoreOpen(!moreOpen); }}>
              Ещё <CaretDown size={14} aria-hidden />
            </button>
            {moreOpen && <div id="catalog-more-links">
              <Link prefetch={false} href="/organizations" aria-current={current === '/organizations' ? 'page' : undefined}
                onClick={() => setMoreOpen(false)}>Организации</Link>
              <Link prefetch={false} href="/faq" aria-current={current === '/faq' ? 'page' : undefined}
                onClick={() => setMoreOpen(false)}>Вопросы и ответы</Link>
              <FeedbackTrigger variant="menu" onClick={() => { setMoreOpen(false); setFeedbackOpen(true); }} />
            </div>}
          </div> : <FeedbackTrigger variant="nav" onClick={() => setFeedbackOpen(true)} />}
          <Link
            prefetch={false}
            href="/search"
            aria-current={isActive('/search') ? 'page' : undefined}
            aria-label="Поиск"
            title="Поиск"
            className={`px-3 py-1.5 rounded-lg no-underline transition-colors flex items-center ${
              isActive('/search')
                ? 'text-zinc-50 bg-zinc-800/70'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
            }`}
          >
            <MagnifyingGlass size={18} weight="bold" />
          </Link>
        </nav>

        {/* Desktop auth — right */}
        <div className="hidden lg:flex gap-2 items-center shrink-0">
          {me ? (
            <>
              {me.orgSlug && (
                <Link
                  prefetch={false}
                  href={`/watch/${me.orgSlug}`}
                  title="Моя страница"
                  className="flex items-center gap-1.5 text-zinc-400 hover:text-white no-underline text-sm
                    transition-colors px-2 py-2 rounded-lg hover:bg-zinc-800/50"
                >
                  <Monitor size={16} />
                  <span data-site-label className="sr-only xl:not-sr-only">Моя страница</span>
                </Link>
              )}
              {executorStudio && (
                <Link prefetch={false} href={executorStudio} aria-current={isActive('/dashboard') ? 'page' : undefined}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm text-zinc-300 no-underline hover:text-white hover:bg-zinc-800/50">
                  <Broadcast size={16} /> Студия
                </Link>
              )}
              {home && HomeIcon && (
                <Link
                  prefetch={false}
                  href={homeHref}
                  title={executorStudio ? home.label : undefined}
                  aria-current={pathname === homeHref || (me.role === 'org_admin' && isActive(homeHref)) ? 'page' : undefined}
                  className="flex items-center gap-1.5 rounded-lg bg-brand-hover px-3 py-2 text-sm font-medium
                    text-white no-underline transition-colors hover:bg-red-700 active:scale-[0.98]"
                >
                  <HomeIcon size={16} weight="fill" />
                  {executorStudio ? <span data-site-label>{home.label}</span> : home.label}
                </Link>
              )}
              <button
                onClick={handleLogout}
                title="Выйти"
                className="flex items-center gap-1.5 text-zinc-400 hover:text-white border border-zinc-800 px-3 py-2
                  rounded-lg text-sm transition-colors hover:border-zinc-700 hover:bg-zinc-800/50"
              >
                <SignOut size={16} />
                <span data-site-label className="sr-only xl:not-sr-only">Выйти</span>
              </button>
            </>
          ) : (
            <Link
              prefetch={false}
              href="/login"
              className="flex items-center gap-1.5 text-zinc-300 hover:text-white no-underline bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 rounded-lg text-sm font-medium transition-all duration-200 active:scale-[0.98]"
            >
              <SignIn size={16} />
              Войти
            </Link>
          )}
        </div>

        {compact === false && <button
          ref={toggle}
          aria-controls={menuOpen ? 'site-menu' : undefined}
          aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'}
          aria-expanded={menuOpen}
          onClick={() => {
            // В WebKit нажатие само по себе не переводит фокус на кнопку.
            toggle.current?.focus({ preventScroll: true });
            setMenuOpen((v) => !v);
          }}
          className="lg:hidden ml-auto flex items-center justify-center w-11 h-11 text-zinc-400 hover:text-zinc-200 bg-transparent border-none cursor-pointer rounded-lg hover:bg-zinc-800/50 transition-colors"
        >
          {menuOpen ? <X size={20} /> : <List size={20} />}
        </button>}
      </div>

      {menuOpen && (
        <div className="lg:hidden absolute inset-x-0 top-full h-[calc(100dvh-100%)] bg-black/50"
          onClick={event => { if (event.target === event.currentTarget) setMenuOpen(false); }}>
          <nav id="site-menu" aria-label="Разделы сайта"
            className="flex max-h-full flex-col overflow-y-auto overscroll-contain border-t border-zinc-800/60
              bg-surface-elevated pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] gap-0.5 shadow-xl shadow-black/30
              pl-[calc(0.75rem+env(safe-area-inset-left))] pr-[calc(0.75rem+env(safe-area-inset-right))]">
            {NAV_LINKS.filter(link => link.href !== '/athletes').map((link) => (
              <Link
                prefetch={false}
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}
                className={`px-4 py-3 rounded-lg text-sm no-underline transition-colors ${
                  isActive(link.href)
                    ? 'text-zinc-50 bg-zinc-800/70 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40'
                }`}
              >
                {link.label}
              </Link>
            ))}
            <Link
              prefetch={false}
              href="/search"
              aria-current={isActive('/search') ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
              className={`px-4 py-3 rounded-lg text-sm no-underline transition-colors ${
                isActive('/search')
                  ? 'text-zinc-50 bg-zinc-800/70 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40'
              }`}
            >
              Поиск
            </Link>

            <FeedbackTrigger
              variant="menu"
              onClick={() => { setMenuOpen(false); setFeedbackOpen(true); }}
            />

            <div className="border-t border-zinc-800/40 mt-2 pt-2 flex flex-col gap-0.5">
              {me ? (
                <>
                  {me.orgSlug && (
                    <Link prefetch={false} href={`/watch/${me.orgSlug}`} onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-3 text-zinc-400 hover:text-zinc-200 no-underline text-sm rounded-lg hover:bg-zinc-800/40 transition-colors">
                      <Monitor size={16} /> Моя страница
                    </Link>
                  )}
                  {executorStudio && (
                    <Link prefetch={false} href={executorStudio} onClick={() => setMenuOpen(false)}
                      aria-current={isActive('/dashboard') ? 'page' : undefined}
                      className="flex items-center gap-2 px-4 py-3 text-zinc-400 hover:text-zinc-200 no-underline text-sm rounded-lg hover:bg-zinc-800/40">
                      <Broadcast size={16} /> Студия
                    </Link>
                  )}
                  {home && HomeIcon && (
                    <Link prefetch={false} href={homeHref} onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-3 text-red-400 no-underline text-sm font-medium rounded-lg hover:bg-brand/10 transition-colors">
                      <HomeIcon size={16} weight="fill" /> {home.label}
                    </Link>
                  )}
                  <button onClick={() => { handleLogout(); setMenuOpen(false); }}
                    className="flex items-center gap-2 px-4 py-3 text-zinc-400 hover:text-zinc-200 bg-transparent border-none text-sm rounded-lg hover:bg-zinc-800/40 transition-colors cursor-pointer text-left w-full">
                    <SignOut size={16} /> Выйти
                  </button>
                </>
              ) : (
                <Link prefetch={false} href="/login" onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2 px-4 py-3 text-zinc-300 no-underline text-sm font-medium rounded-lg hover:bg-zinc-800/40 transition-colors">
                  <SignIn size={16} /> Войти
                </Link>
              )}
            </div>
          </nav>
        </div>
      )}

      {feedbackOpen && <FeedbackModal onClose={() => setFeedbackOpen(false)} />}
    </header>
  );
}
