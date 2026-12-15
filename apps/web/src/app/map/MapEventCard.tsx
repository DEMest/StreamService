'use client';

import { useQuery } from '@tanstack/react-query';
import { X } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { levels, tournamentDates } from '@/lib/tournament';
import { TournamentSubscription } from '@/components/TournamentSubscription';

export function MapEventCard({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const href = `/events/${encodeURIComponent(eventId)}`;
  const detail = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: ({ signal }) => api.get<ApiSchemas['EventDetailDto']>(`/v1/public${href}`, { signal }),
    retry: retryRateLimitedRead,
    refetchInterval: 15_000,
  });
  const event = detail.data;
  const missing = detail.error instanceof ApiRequestError && detail.error.status === 404;

  return (
    <section aria-label="Турнир на карте" className="max-h-[45%] shrink-0 overflow-auto bg-surface-elevated">
      <div className="relative mx-auto max-w-2xl space-y-2 break-words p-4 text-sm">
        <button type="button" aria-label="Закрыть карточку турнира" onClick={onClose}
          className="absolute right-1 top-1 grid size-11 place-items-center rounded-full hover:bg-zinc-800">
          <X size={20} aria-hidden />
        </button>
        {detail.isPending && <p role="status">Загружаем турнир…</p>}
        {missing ? <p role="status">Турнир недоступен.</p> : detail.isError ? (
          <p role="status" className="pr-10">Не удалось загрузить турнир.{' '}
            <button type="button" className="underline" onClick={() => void detail.refetch()}>Повторить</button>
          </p>
        ) : event && <>
          <div className="pr-8">
            <p className="text-xs font-medium text-[#f7d155]">
              {[levels[event.level], event.sport].filter(Boolean).join(' · ')}
            </p>
            <h2 className="text-lg font-bold text-white">{event.title}</h2>
          </div>
          <p>{tournamentDates(event)}<br />{[event.city, event.address].filter(Boolean).join(', ') || 'Место не указано'}</p>
          <p className="text-zinc-400">
            Ковров {event.venues.length} · Схваток в эфире {event.venues.filter(v => v.liveBout).length}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {event.isLive ? (
              <Link href={`${href}/multiview`} prefetch={false}
                className="rounded-xl bg-[#f7d155] px-4 py-3 font-semibold text-zinc-950">Смотреть</Link>
            ) : event.status === 'waiting' && (
              <TournamentSubscription key={event.id} eventId={event.id} subscribed={event.subscribed} />
            )}
            <Link href={href} prefetch={false} className="rounded-xl bg-zinc-800 px-4 py-3 font-semibold text-white">
              Лента турнира
            </Link>
          </div>
        </>}
      </div>
    </section>
  );
}
