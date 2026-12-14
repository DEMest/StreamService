'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Broadcast, Cards, VideoCamera, X } from '@phosphor-icons/react';
import { useMe } from '@/hooks/useMe';
import type { ApiSchemas } from '@/lib/api';
import { homeForRole } from '@/lib/sections';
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
  aria-[current]:font-bold aria-[current]:text-white`;

export function TournamentNavigation() {
  const pathname = usePathname();
  const { eventId } = useParams<{ eventId?: string }>();
  const me = useMe();
  const [choosing, setChoosing] = useState(false);
  const multiview = pathname.endsWith('/multiview');
  // Страницы схваток, табло и мультивью уже запрашивают этот турнир.
  const event = useQuery<ApiSchemas['EventDetailDto']>({
    queryKey: ['public-event', eventId],
    queryFn: skipToken,
  });

  const liveHref = eventId && event.data?.isLive && !event.isError
    ? `/events/${encodeURIComponent(eventId)}/multiview` : undefined;

  return (
    <nav aria-label="Навигация по турнирам"
      className="flex shrink-0 border-t border-white/10 bg-surface-elevated pb-[env(safe-area-inset-bottom)]
        pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <Link href={eventId ? '/events' : pathname} prefetch={false} aria-current={multiview ? undefined : 'page'}
        onClick={e => { if (!eventId) e.preventDefault(); }} className={tab}>
        <Cards size={23} weight={multiview ? 'regular' : 'fill'} aria-hidden />
        Лента
      </Link>
      {liveHref ? (
        <Link href={liveHref} prefetch={false}
          aria-current={multiview ? 'page' : undefined} onClick={e => { if (multiview) e.preventDefault(); }} className={tab}>
          <Broadcast size={23} className={multiview ? 'text-red-400' : ''} weight={multiview ? 'bold' : 'regular'} aria-hidden />
          Эфир
        </Link>
      ) : (
        <button type="button" aria-haspopup="dialog" aria-current={multiview ? 'page' : undefined}
          onClick={() => setChoosing(true)} className={tab}>
          <Broadcast size={23} aria-hidden />
          Эфир
        </button>
      )}
      {me?.role === 'org_admin' && (
        <Link href={homeForRole(me.role)} prefetch={false} className={tab}>
          <VideoCamera size={23} aria-hidden />
          Студия
        </Link>
      )}
      {choosing && <LivePicker onClose={() => setChoosing(false)} />}
    </nav>
  );
}
