'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowSquareOut } from '@phosphor-icons/react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api, type ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS, scoreboardUrl } from '@/lib/scoreboard';

type StudioBout = ApiSchemas['StudioBoutDto'];
type StudioEvent = ApiSchemas['StudioScoreboardDto'];
type Action = ApiSchemas['StudioScoreActionDto'];

const eventsUrl = '/v1/org/scoreboard/events';
const eventStatusLabels: Record<ApiSchemas['EventStatus'], string> = {
  waiting: 'Ожидание', live: 'Турнир идёт', finished: 'Турнир завершён',
};
const selectClass = 'w-full rounded-lg border border-zinc-700 bg-surface-primary px-3 py-2.5 text-zinc-100';
const buttonClass = 'rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-medium hover:border-brand disabled:opacity-40';
const primaryButton = 'rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-40';

function boutLabel(bout: StudioBout): string {
  return `${bout.redLastName ?? 'Красный'} — ${bout.blueLastName ?? 'Синий'}`;
}

function PeriodClock({ clock, revision, onAction }: {
  clock: ApiSchemas['BoutClockDto'];
  revision: number;
  onAction: (action: Action) => void;
}) {
  const [duration, setDuration] = useState(String(clock.durationSeconds));
  const [seconds, setSeconds] = useState(Math.ceil(clock.remainingMs / 1000));
  useEffect(() => {
    const deadline = performance.now() + clock.remainingMs;
    setSeconds(Math.ceil(clock.remainingMs / 1000));
    if (!clock.running) return;
    const interval = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setSeconds(left);
      if (!left) window.clearInterval(interval);
    }, 100);
    return () => window.clearInterval(interval);
  }, [clock]);
  const durationSeconds = Number(duration);
  const valid = Number.isInteger(durationSeconds) && durationSeconds > 0 && durationSeconds <= 2147483;
  const running = clock.running && seconds > 0;
  const format = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="space-y-3 rounded-lg bg-surface-primary p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <strong className="text-xl tabular-nums">{format(Math.floor(seconds / 60))}:{format(seconds % 60)} · {clock.period}-й период</strong>
        <button type="button" className={primaryButton} disabled={!seconds}
          onClick={() => onAction({ revision, kind: running ? 'pauseClock' : 'resumeClock' })}>
          {running ? 'Пауза' : 'Запустить'}
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">Длительность, сек.
          <input type="number" min={1} max={2147483} className={selectClass + ' mt-1 block'} value={duration}
            onChange={(e) => setDuration(e.target.value)} />
        </label>
        <button type="button" className={buttonClass} disabled={!valid}
          onClick={() => onAction({ revision, kind: 'resetClock', durationSeconds })}>Сбросить таймер</button>
        <button type="button" className={buttonClass} disabled={!valid}
          onClick={() => onAction({ revision, kind: 'nextPeriod', durationSeconds })}>Следующий период</button>
      </div>
      <p className="text-xs text-zinc-400">Длительность применяется при сбросе или смене периода.</p>
    </div>
  );
}

function ScoreEditor({ bout, canStart, busy, error, onAction }: {
  bout: StudioBout;
  canStart: boolean;
  busy: boolean;
  error?: string;
  onAction: (action: Action) => void;
}) {
  const [red, setRed] = useState(String(bout.redScore));
  const [blue, setBlue] = useState(String(bout.blueScore));
  const score = { redScore: Number(red), blueScore: Number(blue) };
  const valid = /^\d+$/.test(red) && /^\d+$/.test(blue)
    && score.redScore <= 2147483647 && score.blueScore <= 2147483647;
  const changed = score.redScore !== bout.redScore || score.blueScore !== bout.blueScore;
  const send = (kind: Action['kind']) => onAction({
    kind, revision: bout.revision, ...((kind === 'score' || kind === 'finish') && score),
  });

  return (
    <form className="space-y-4 rounded-xl border border-zinc-800 bg-surface-elevated p-4 sm:p-5" onSubmit={(event) => {
      event.preventDefault();
      if (bout.status === 'live' && valid && changed && !busy) send('score');
    }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium text-zinc-100">{boutLabel(bout)}</h2>
        <span className={bout.status === 'live' ? 'text-sm font-semibold text-emerald-400' : 'text-sm text-zinc-400'}>
          {BOUT_STATUS_LABELS[bout.status] ?? BOUT_STATUS_LABELS.waiting}
        </span>
      </div>
      <fieldset disabled={busy} className="space-y-4">
        {bout.clock && <PeriodClock key={bout.clock.durationSeconds} clock={bout.clock} revision={bout.revision} onAction={onAction} />}
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0 space-y-1.5 text-sm font-medium text-rose-300">
            <span className="block break-words">Красный{bout.redLastName ? ` · ${bout.redLastName}` : ''}</span>
            <input aria-label="Счёт красного" inputMode="numeric" maxLength={10} value={red} onChange={(event) => setRed(event.target.value)} disabled={bout.status === 'finished'} className={`${selectClass} border-rose-900/70 text-center text-2xl tabular-nums`} />
          </label>
          <label className="min-w-0 space-y-1.5 text-sm font-medium text-sky-300">
            <span className="block break-words">Синий{bout.blueLastName ? ` · ${bout.blueLastName}` : ''}</span>
            <input aria-label="Счёт синего" inputMode="numeric" maxLength={10} value={blue} onChange={(event) => setBlue(event.target.value)} disabled={bout.status === 'finished'} className={`${selectClass} border-sky-900/70 text-center text-2xl tabular-nums`} />
          </label>
        </div>
        {!valid && <p className="text-sm text-rose-300">Введите целый неотрицательный счёт для обоих участников.</p>}
        <div className="flex flex-wrap gap-2">
          {canStart && bout.status === 'waiting' && <button className={primaryButton} type="button" onClick={() => send('start')}>Начать схватку</button>}
          {bout.status === 'live' && <button className={primaryButton} type="submit" disabled={!valid || !changed}>Сохранить счёт</button>}
          {bout.status !== 'finished' && <button className={buttonClass} type="button" disabled={!valid} onClick={() => send('finish')}>
            {bout.status === 'waiting' ? 'Записать итог' : 'Завершить схватку'}
          </button>}
          <button className={buttonClass} type="button" disabled={!bout.canUndo} onClick={() => send('undo')}>Отменить изменение счёта или статуса</button>
        </div>
      </fieldset>
      {busy && <p role="status" className="text-sm text-zinc-400">Сохраняем действие…</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </form>
  );
}

function EventDesk({ event }: { event: StudioEvent }) {
  const client = useQueryClient();
  const [venueId, setVenueId] = useState<string>();
  const [boutId, setBoutId] = useState<string>();
  const venue = event.venues.find(({ id }) => id === venueId)
    ?? event.venues.find(({ bouts }) => bouts.some(({ status }) => status === 'live')) ?? event.venues[0];
  const bout = venue?.bouts.find(({ id }) => id === boutId)
    ?? venue?.bouts.find(({ status }) => status === 'live')
    ?? venue?.bouts.find(({ status }) => status === 'waiting') ?? venue?.bouts[0];

  const queryKey = ['studio-scoreboard', event.id];
  const eventUrl = `${eventsUrl}/${encodeURIComponent(event.id)}`;
  const eventAction = useMutation({
    mutationFn: (command: 'start' | 'finish') => api.post<ApiSchemas['StudioEventDto']>(`${eventUrl}/${command}`),
    onSuccess: (updated) => client.setQueryData<StudioEvent>(queryKey, (current) => current && ({ ...current, ...updated })),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const action = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Action }) => api.post<StudioBout>(
      `${eventUrl}/bouts/${encodeURIComponent(id)}/actions`, data,
    ),
    onSuccess: (updated) => client.setQueryData<StudioEvent>(queryKey, (current) => current && ({
      ...current,
      venues: current.venues.map((item) => ({
        ...item,
        bouts: item.bouts.map((existing) => existing.id === updated.id && updated.revision >= existing.revision ? updated : existing),
      })),
    })),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-zinc-100">{event.title}</h2>
        {event.isPublished && <Link href={scoreboardUrl(event.id)} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-sm text-zinc-300 hover:text-white">
          Табло для зрителей <ArrowSquareOut size={16} />
        </Link>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm text-zinc-300">
          {event.isPublished ? eventStatusLabels[event.status] : 'Черновик'}
        </p>
        {event.isPublished && event.status === 'waiting' && (
          <button type="button" className={primaryButton} disabled={eventAction.isPending || action.isPending}
            onClick={() => eventAction.mutate('start')}>
            Начать турнир
          </button>
        )}
        {event.isPublished && event.status === 'live' && (
          <button type="button" className={buttonClass} disabled={eventAction.isPending || action.isPending}
            onClick={() => { if (confirm('Завершить турнир? Запустить его повторно нельзя.')) eventAction.mutate('finish'); }}>
            Завершить турнир
          </button>
        )}
      </div>
      {eventAction.isError && <p role="alert" className="text-sm text-rose-300">{eventAction.error.message}</p>}
      {event.venues.length === 0 && <p className="text-sm text-zinc-400">У турнира пока нет ковров.</p>}
      <div className="flex flex-wrap gap-2" aria-label="Ковры">
        {event.venues.map((item) => <button key={item.id} type="button" aria-pressed={venue?.id === item.id}
          className={`${buttonClass} aria-pressed:border-brand aria-pressed:bg-brand/10`} onClick={() => {
            setVenueId(item.id);
            setBoutId(undefined);
          }}>
          {item.name || `Ковёр ${item.number}`}
        </button>)}
      </div>
      {venue && !bout && <p className="text-sm text-zinc-400">На этом ковре пока нет схваток.</p>}
      {bout && venue && <>
        <label className="block space-y-1.5 text-sm text-zinc-300">
          <span>Схватка</span>
          <select className={selectClass} value={bout.id} onChange={(event) => setBoutId(event.target.value)}>
            {venue.bouts.map((item) => <option key={item.id} value={item.id}>
              {boutLabel(item)} · {BOUT_STATUS_LABELS[item.status] ?? BOUT_STATUS_LABELS.waiting}
            </option>)}
          </select>
        </label>
        <ScoreEditor key={`${bout.id}:${bout.status}:${bout.redScore}:${bout.blueScore}`} bout={bout}
          canStart={event.isPublished && event.status !== 'finished'} busy={action.isPending || eventAction.isPending}
          error={action.variables?.id === bout.id ? action.error?.message : undefined}
          onAction={(data) => {
            setVenueId(venue.id);
            setBoutId(bout.id);
            action.mutate({ id: bout.id, data });
          }} />
      </>}
    </section>
  );
}

export default function StudioScoreboardPage() {
  const [selectedId, setSelectedId] = useState<string>();
  const events = useInfiniteQuery({
    queryKey: ['studio-scoreboard-events'],
    queryFn: ({ pageParam }) => api.get<ApiSchemas['StudioEventsDto']>(pageParam ? `${eventsUrl}?cursor=${encodeURIComponent(pageParam)}` : eventsUrl),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const choices = events.data?.pages.flatMap(({ items }) => items) ?? [];
  const eventId = choices.find(({ id }) => id === selectedId)?.id ?? choices[0]?.id;
  const event = useQuery({
    queryKey: ['studio-scoreboard', eventId],
    queryFn: () => api.get<StudioEvent>(`${eventsUrl}/${encodeURIComponent(eventId!)}`),
    enabled: Boolean(eventId),
    refetchInterval: 15_000,
  });

  return (
    <DashboardLayout>
      <main className="mx-auto max-w-[820px] space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-zinc-100">
          <ArrowLeft size={16} /> Панель управления
        </Link>
        <h1 className="text-xl font-semibold text-zinc-50">Ведение счёта</h1>
        {events.isPending && <p role="status" className="text-sm text-zinc-400">Загружаем турниры…</p>}
        {events.isError && <p role="alert" className="text-sm text-rose-300">{events.error.message}</p>}
        {events.isSuccess && choices.length === 0 && <p className="text-sm text-zinc-400">У организации пока нет турниров.</p>}
        {choices.length > 0 && <label className="block space-y-1.5 text-sm text-zinc-300">
          <span>Турнир</span>
          <select className={selectClass} value={eventId} onChange={(event) => setSelectedId(event.target.value)}>
            {choices.map(({ id, title, isPublished }) => <option key={id} value={id}>{title}{isPublished ? '' : ' · Черновик'}</option>)}
          </select>
        </label>}
        {events.hasNextPage && <button className={buttonClass} type="button" disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
        {eventId && event.isPending && <p role="status" className="text-sm text-zinc-400">Загружаем схватки…</p>}
        {event.isError && <p role="alert" className="text-sm text-rose-300">{event.error.message}</p>}
        {event.data && !event.isError && <EventDesk key={event.data.id} event={event.data} />}
      </main>
    </DashboardLayout>
  );
}
