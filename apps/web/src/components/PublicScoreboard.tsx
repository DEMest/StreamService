'use client';

import Link from 'next/link';
import { CaretLeft } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { BoutResult, boutScoreText } from './BoutResult';
import { OfficialsClock } from './TimingOverlay';

type Bout = ApiSchemas['PublicScoreboardBoutDto'];

export function PublicScoreboard({ eventId }: { eventId: string }) {
  const url = `/v1/public/events/${encodeURIComponent(eventId)}`;
  const { snapshot, connected, bouts: latest, timelines, schedule } = usePublicScoreboard(eventId, true, true);
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(url),
    staleTime: 30_000,
    retry: false,
  });

  const unavailable = snapshot.error instanceof ApiRequestError && snapshot.error.status === 404;
  const bouts = Array.from(latest.values()).sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live'));
  const venueNames = new Map(event.data?.venues?.map(venue => [venue.number, venue.name]));
  const venues = new Map<number, Bout[]>();
  for (const bout of bouts) {
    const group = venues.get(bout.venueNumber);
    if (group) group.push(bout);
    else venues.set(bout.venueNumber, [bout]);
  }

  return (
    <main className="viewer-page viewer-scoreboard mx-auto min-h-0 w-full max-w-5xl flex-1 space-y-5 overflow-y-auto px-4 pb-8 pt-3 text-zinc-100 sm:px-6">
      <header className="space-y-1.5">
        <Link
          prefetch={false}
          href={`/events/${encodeURIComponent(eventId)}?feed=1`}
          className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-sm text-zinc-300 hover:bg-zinc-800"
        >
          <CaretLeft size={16} aria-hidden /> К схваткам
        </Link>
        {!unavailable && event.data?.isLive && <Link prefetch={false} href={`/events/${encodeURIComponent(eventId)}/multiview`}
          className="ml-3 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold hover:bg-zinc-800">Мультивью</Link>}
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{(!unavailable && event.data?.title) || 'Табло турнира'}</h1>
        {!unavailable && snapshot.data && <p className="text-sm text-zinc-400" role="status">
          {snapshot.isError || snapshot.isPaused ? 'Восстанавливаем связь с табло…'
            : connected ? 'Обновление в реальном времени' : 'Обновления могут задерживаться'}
        </p>}
      </header>
      {snapshot.isPending && <p className="text-zinc-400" role="status">Загружаем табло…</p>}
      {unavailable && <p className="text-zinc-400" role="alert">Табло турнира недоступно.</p>}
      {snapshot.isError && !unavailable && !snapshot.data && <p className="text-zinc-400" role="status">Не удалось загрузить табло. Подключаемся снова…</p>}
      {schedule.isError && !unavailable && <button className="underline" onClick={() => void schedule.refetch()}>
        Не удалось загрузить всё расписание. Повторить</button>}
      {snapshot.isSuccess && schedule.isSuccess && !bouts.length && <p className="text-zinc-400">На табло пока нет схваток.</p>}
      {!unavailable && <div className="grid items-start gap-4 md:grid-cols-2">
        {Array.from(venues).sort(([first], [second]) => first - second).map(([number, rows]) => (
          <section key={number} className="space-y-3 rounded-xl border border-zinc-800 bg-surface-elevated p-4">
            <h2 className="font-medium text-zinc-200">{venueNames.get(number) || `Ковёр ${number}`}</h2>
            <ul className="divide-y divide-zinc-800">
              {rows.map((bout) => <li key={bout.id} aria-live="polite" aria-atomic="true"
                className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 py-3 text-center">
                <span className={bout.status === 'live' ? 'col-span-3 text-xs font-semibold text-emerald-400' : 'col-span-3 text-xs text-zinc-400'}>
                  {BOUT_STATUS_LABELS[bout.status] ?? BOUT_STATUS_LABELS.waiting}
                </span>
                <span className="break-words text-sm text-rose-300">
                  {bout.redLastName && <span className="hidden lg:block">Красный угол</span>}
                  <span>{bout.redLastName ?? 'Красный'}</span>
                </span>
                <span className="whitespace-nowrap text-xl font-semibold tabular-nums">
                  {boutScoreText(bout)}
                </span>
                <span className="break-words text-sm text-sky-300">
                  {bout.blueLastName && <span className="hidden lg:block">Синий угол</span>}
                  <span>{bout.blueLastName ?? 'Синий'}</span>
                </span>
                <BoutResult bout={bout} className="col-span-3" />
                {bout.venueId && bout.status === 'live' && <div className="col-span-3">
                  <OfficialsClock boutId={bout.id} timeline={timelines.get(bout.venueId)} />
                </div>}
              </li>)}
            </ul>
          </section>
        ))}
      </div>}
    </main>
  );
}
