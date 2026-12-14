'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Broadcast, Buildings, Cards, Megaphone, User, VideoCamera, X } from '@phosphor-icons/react';
import { useMe } from '@/hooks/useMe';
import type { ApiSchemas } from '@/lib/api';
import { homeForRole, isAdminPath } from '@/lib/sections';
import { initialSettings, saveFeed } from './feedSettings';
import { eventCards, useEventPages } from './useEventPages';

function LivePicker({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useEventPages({ mode: 'live' });
  const events = eventCards(live.data);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="live-title"
      onClose={onClose}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      className="w-[min(28rem,92vw)] max-h-[80dvh] overscroll-contain rounded-2xl border border-white/10
        bg-surface-elevated text-white shadow-xl backdrop:bg-black/70"
    >
      <div className="sticky top-0 flex items-center justify-between border-b border-white/10 bg-surface-elevated pl-5 pr-2 py-2">
        <h2 id="live-title" className="font-bold text-lg">Сейчас в эфире</h2>
        <button type="button" aria-label="Закрыть" onClick={() => dialog.current?.close()}
          className="grid size-11 place-items-center rounded-full text-zinc-300 hover:bg-white/10">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="p-3 text-center">
        {live.isPending ? <p role="status" className="py-5 text-zinc-300">Загружаем эфиры…</p>
          : !live.isError && !events.length && <p role="status" className="py-5 text-zinc-300">Сейчас эфиров нет</p>}
        {events.map(event => (
          <Link key={event.id} href={`/events/${encodeURIComponent(event.id)}/multiview`} prefetch={false}
            onClick={() => {
              // В общем списке эфиров турнир может быть за пределами фильтров ленты.
              saveFeed(initialSettings, event.id);
              dialog.current?.close();
            }}
            className="flex items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/10">
            <Broadcast aria-hidden className="shrink-0 text-red-400" size={22} />
            <span className="min-w-0 break-words font-semibold">{event.title}
              <span className="block text-sm font-normal text-zinc-400">{[event.sport, event.city].filter(Boolean).join(' · ')}</span>
            </span>
          </Link>
        ))}
        {live.isError && <p role="alert" className="pt-3 text-zinc-300">Не удалось загрузить эфиры</p>}
        {(live.hasNextPage || live.isError || !events.length) && !live.isPending && (
          <button type="button" className="min-h-11 px-4 text-sm font-semibold underline" disabled={live.isFetching}
            onClick={() => void (live.hasNextPage && !live.isRefetchError ? live.fetchNextPage() : live.refetch())}>
            {live.isFetching ? 'Загружаем…' : live.isError ? 'Повторить' : live.hasNextPage ? 'Ещё турниры' : 'Обновить'}
          </button>
        )}
      </div>
    </dialog>
  );
}

const tab = `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium
  text-zinc-400 hover:text-white focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-white
  aria-[current]:font-bold aria-[current]:text-[#f7d155] [&>svg]:h-7 [&>svg]:w-12 [&>svg]:rounded-full [&>svg]:py-0.5
  [&[aria-current]>svg]:bg-[#f7d155] [&[aria-current]>svg]:text-zinc-950`;

export function TournamentNavigation({ fixed = false }: { fixed?: boolean }) {
  const pathname = usePathname();
  const params = useParams<{ eventId?: string }>();
  const eventId = pathname.startsWith('/events/') ? params.eventId : undefined;
  const me = useMe();
  const [choosing, setChoosing] = useState(false);
  const inPanel = isAdminPath(pathname);
  const onFeed = pathname === '/' || pathname === '/events';
  const multiview = !!eventId && pathname.endsWith('/multiview');
  const feedSelected = onFeed || (!!eventId && !multiview);
  const profile = pathname === '/profile';
  const home = me && homeForRole(me.role);
  // На служебных доменах нет API турниров. Открываем тот же список
  // на основном сайте и убираем метку, чтобы не открыть его повторно.
  useEffect(() => {
    if (pathname !== '/events' || typeof window === 'undefined' || window.location.hash !== '#live') return;
    window.history.replaceState(window.history.state, '', pathname + window.location.search);
    setChoosing(true);
  }, [pathname]);
  // Страницы схваток, табло и мультивью уже запрашивают этот турнир.
  const event = useQuery<ApiSchemas['EventDetailDto']>({
    queryKey: ['public-event', eventId],
    queryFn: skipToken,
  });

  const liveHref = eventId && event.data?.isLive && !event.isError
    ? `/events/${encodeURIComponent(eventId)}/multiview` : undefined;

  return (
    <nav aria-label="Навигация по турнирам" data-phone-tabs={fixed ? 'fixed' : 'inline'}
      className={`flex shrink-0 border-t border-white/10 bg-surface-elevated pb-[env(safe-area-inset-bottom)]
        ${fixed ? 'fixed inset-x-0 bottom-0 z-30 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]' : ''}`}>
      {inPanel ? (
        <>
          <a href="/events" className={tab}><Cards size={23} aria-hidden />Лента</a>
          <a href="/events#live" className={tab}><Broadcast size={23} aria-hidden />Эфир</a>
          <a href="/profile" className={tab}><User size={23} aria-hidden />Профиль</a>
        </>
      ) : (
        <>
          <Link href={eventId ? '/events' : onFeed ? pathname : '/'} prefetch={false}
            aria-current={feedSelected ? 'page' : undefined}
            onClick={e => { if (onFeed) e.preventDefault(); }} className={tab}>
            <Cards size={23} weight={feedSelected ? 'fill' : 'regular'} aria-hidden />
            Лента
          </Link>
          {liveHref ? (
            <Link href={liveHref} prefetch={false}
              aria-current={multiview ? 'page' : undefined} onClick={e => { if (multiview) e.preventDefault(); }} className={tab}>
              <Broadcast size={23} weight={multiview ? 'bold' : 'regular'} aria-hidden />
              Эфир
            </Link>
          ) : (
            <button type="button" aria-haspopup="dialog" aria-current={multiview ? 'page' : undefined}
              onClick={() => setChoosing(true)} className={tab}>
              <Broadcast size={23} aria-hidden />
              Эфир
            </button>
          )}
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
      {choosing && <LivePicker onClose={() => setChoosing(false)} />}
    </nav>
  );
}
