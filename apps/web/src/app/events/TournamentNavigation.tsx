'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { Broadcast, Buildings, Cards, MapTrifold, Megaphone, User, VideoCamera } from '@phosphor-icons/react';
import { useMe } from '@/hooks/useMe';
import { homeForRole, isAdminPath } from '@/lib/sections';

const tab = `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium
  text-zinc-400 hover:text-white focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-white
  aria-[current]:font-bold aria-[current]:text-[#f7d155] [&>svg]:h-7 [&>svg]:w-12 [&>svg]:rounded-full [&>svg]:py-0.5
  [&[aria-current]>svg]:bg-[#f7d155] [&[aria-current]>svg]:text-zinc-950`;

export function TournamentNavigation({ fixed = false }: { fixed?: boolean }) {
  const pathname = usePathname();
  const { streamSlug } = useParams<{ streamSlug?: string }>();
  const me = useMe();
  const inPanel = isAdminPath(pathname);
  const onFeed = pathname === '/' || pathname === '/events';
  const inTournament = pathname.startsWith('/events/');
  const multiview = inTournament && pathname.endsWith('/multiview');
  const feedSelected = onFeed || (inTournament && !multiview);
  const onMap = pathname === '/map';
  const onStreams = pathname === '/streams';
  const watching = !!streamSlug && pathname.startsWith('/watch/') && !pathname.endsWith('/archive');
  const liveSelected = onStreams || multiview || watching;
  const profile = pathname === '/profile';
  const home = me && homeForRole(me.role);

  return (
    <nav aria-label="Навигация по турнирам" data-phone-tabs={fixed ? 'fixed' : 'inline'}
      className={`flex shrink-0 border-t border-white/10 bg-surface-elevated pb-[env(safe-area-inset-bottom)]
        ${fixed ? 'fixed inset-x-0 bottom-0 z-30 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]' : ''}`}>
      {inPanel ? (
        <>
          <a href="/events" className={tab}><Cards size={23} aria-hidden />Лента</a>
          <a href="/map" className={tab}><MapTrifold size={23} aria-hidden />Карта</a>
          <a href="/streams" className={tab}><Broadcast size={23} aria-hidden />Эфир</a>
          <a href="/profile" className={tab}><User size={23} aria-hidden />Профиль</a>
        </>
      ) : (
        <>
          <Link href={inTournament ? '/events' : onFeed ? pathname : '/'} prefetch={false}
            aria-current={feedSelected ? 'page' : undefined}
            onClick={e => { if (onFeed) e.preventDefault(); }} className={tab}>
            <Cards size={23} weight={feedSelected ? 'fill' : 'regular'} aria-hidden />
            Лента
          </Link>
          <Link href="/map" prefetch={false} aria-current={onMap ? 'page' : undefined}
            onClick={e => { if (onMap) e.preventDefault(); }} className={tab}>
            <MapTrifold size={23} weight={onMap ? 'fill' : 'regular'} aria-hidden />
            Карта
          </Link>
          <Link href="/streams" prefetch={false} aria-current={liveSelected ? 'page' : undefined}
            onClick={e => { if (onStreams) e.preventDefault(); }} className={tab}>
            <Broadcast size={23} weight={liveSelected ? 'bold' : 'regular'} aria-hidden />
            Эфир
          </Link>
          <Link href="/profile" prefetch={false} aria-current={profile ? 'page' : undefined}
            onClick={e => { if (profile) e.preventDefault(); }} className={tab}>
            <User size={23} weight={profile ? 'fill' : 'regular'} aria-hidden />
            Профиль
          </Link>
        </>
      )}
      {me?.role === 'org_admin' && home && !me.account?.needsConsent && !me.account?.needsContextSelection && (
        <Link href={home} prefetch={false} className={tab}
          aria-current={pathname.startsWith('/dashboard') ? 'page' : undefined}>
          <VideoCamera size={23} aria-hidden />
          Студия
        </Link>
      )}
      {home && isAdminPath(home) && (
        <a href={home} className={tab} aria-current={inPanel ? 'page' : undefined}
          onClick={event => { if (pathname === home) event.preventDefault(); }}>
          {me?.role === 'superadmin' ? <Buildings size={23} aria-hidden /> : <Megaphone size={23} aria-hidden />}
          {me?.role === 'superadmin' ? 'Админка' : 'Реклама'}
        </a>
      )}
    </nav>
  );
}
