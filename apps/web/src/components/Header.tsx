'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { homeForRole, isAdminPath } from '@/lib/sections';
import {
  Broadcast, SignIn, SignOut, Monitor, Buildings, MagnifyingGlass, Megaphone, User,
} from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { FeedbackTrigger } from '@/components/FeedbackButton';
import { FeedbackModal } from '@/components/FeedbackModal';
import { useMe } from '@/hooks/useMe';
import { TournamentNavigation } from '@/app/events/TournamentNavigation';
import { studioHref } from './studioHref';
import { PublicHeader } from './afisha/PublicHeader';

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

export function Header() {
  const pathname = usePathname();
  return isAdminPath(pathname)
    ? <AdminHeader pathname={pathname} />
    : <PublicHeader pathname={pathname} />;
}

function AdminHeader({ pathname }: { pathname: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const me = useMe();
  // Роль без своего раздела кнопку не получает вовсе: показать её со ссылкой
  // «/» и чужой подписью хуже, чем не показать.
  const home = me ? HOME_LABEL[me.role] : undefined;
  const homeHref = me?.role === 'account' ? '/profile' : me ? homeForRole(me.role) : '/';
  const profileHref = me ? homeHref + '/profile' : '/profile';
  const studio = studioHref(me);
  const executorStudio = me?.role === 'account' && studio;
  const HomeIcon = home?.icon;

  async function handleLogout() {
    await api.post('/v1/auth/logout', {});
    qc.clear();
    router.push('/login');
  }

  function isActive(href: string) {
    return pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
  }

  const management = studio || (home && isAdminPath(homeHref) ? homeHref : undefined);
  const ManagementIcon = studio ? Broadcast : HomeIcon;

  return <>
    <header
      className="bg-surface-elevated border-b border-zinc-800/60 shrink-0 relative z-40
        [&_:focus-visible]:outline [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2
        [&_:focus-visible]:outline-[#f7d155]
        pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-14 flex items-center">
        {/* Logo — left */}
        <Link prefetch={false} href="/" className="text-zinc-50 no-underline font-bold text-lg tracking-tight hover:text-white transition-colors shrink-0">
          Liga Live
        </Link>

        {/* Desktop nav — centered */}
        <nav data-site-links aria-label="Основные разделы" className="hidden lg:flex items-center xl:gap-1 flex-1 justify-center">
          {NAV_LINKS.map((link) => (
            <Link
              prefetch={false}
              key={link.href}
              href={link.href}
              aria-current={isActive(link.href) ? 'page' : undefined}
              className={`px-2 xl:px-3 py-2 rounded-lg text-sm no-underline transition-colors ${
                isActive(link.href)
                  ? 'text-zinc-50 bg-zinc-800/70 font-medium'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/50'
              }`}
            >
              {link.label}
            </Link>
          ))}
          <FeedbackTrigger variant="nav" onClick={() => setFeedbackOpen(true)} />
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
              <Link prefetch={false} href={profileHref} className="p-2 text-zinc-300" aria-label="Профиль">
                <User size={20} aria-hidden />
              </Link>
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

        <div className="mobile-actions lg:hidden">
          {management && ManagementIcon && <Link prefetch={false} href={management}
            aria-current={(!studio || isActive('/dashboard')) ? 'page' : undefined}>
            <ManagementIcon size={18} aria-hidden />{studio ? 'Студия' : home?.label}
          </Link>}
          <a href={profileHref} aria-label="Профиль"><User size={21} aria-hidden /></a>
        </div>
      </div>
    </header>
    <TournamentNavigation pathname={pathname} current={pathname} orgSlug={me?.orgSlug}
      signedIn={!!me} logout={handleLogout} feedback={() => setFeedbackOpen(true)} />
    {feedbackOpen && <FeedbackModal onClose={() => setFeedbackOpen(false)} />}
  </>;
}
