'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowSquareOut } from '@phosphor-icons/react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { BoutResult, boutScoreText } from '@/components/BoutResult';
import { organizerUrl } from '@/components/dashboard/secretary/secretary';
import { api, type ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS, scoreboardUrl } from '@/lib/scoreboard';
import { secretaryUrl } from '@/lib/sections';
import './scoreboard.css';

type StudioBout = ApiSchemas['StudioBoutDto'];
type StudioEvent = ApiSchemas['StudioScoreboardDto'];
type Action = ApiSchemas['StudioScoreActionDto'];

const eventsUrl = '/v1/org/scoreboard/events';
const eventStatusLabels: Record<ApiSchemas['EventStatus'], string> = {
  waiting: 'Ожидание', live: 'Турнир идёт', finished: 'Турнир завершён',
};
const selectClass = 'w-full rounded-lg border border-studio-control bg-studio-inset px-3 py-2.5 text-studio-title';
const buttonClass = 'studio-button rounded-lg border border-studio-control px-4 py-2.5 text-sm font-medium hover:border-studio-primary disabled:opacity-40';
const primaryButton = 'studio-action rounded-lg bg-studio-primary px-4 py-2.5 text-sm font-medium text-white hover:bg-studio-primary-hover disabled:opacity-40';

function boutLabel(bout: StudioBout): string {
  return `${bout.redLastName ?? 'Красный'} — ${bout.blueLastName ?? 'Синий'}`;
}

function ClipStatus({ bout }: { bout: StudioBout }) {
  const waiting = bout.status === 'waiting';
  const messages: Record<StudioBout['clipStatus'], string> = {
    no_stream: waiting
      ? 'Без клипа. Для нарезки привяжите трансляцию к ковру до старта.'
      : 'Клипа не будет. На старте к ковру не была привязана трансляция.',
    offline: waiting
      ? 'Без клипа. До старта запустите эфир ковра и проверьте запись.'
      : 'Клипа не будет. На старте эфир ковра не шёл.',
    recording_off: waiting
      ? 'Без клипа. Эфир идёт, но запись выключена. Включите её до старта.'
      : 'Клипа не будет. На старте запись трансляции была выключена.',
    ready_to_start: 'Эфир идёт, запись включена. Для нарезки отметьте начало и конец схватки на табло.',
    linked: 'Запись эфира привязана. Для нарезки нажмите «Завершить схватку» после финального свистка.',
    processing: 'Ждём запись и готовим клип. Он может появиться после окончания эфира.',
    ready: 'Клип готов.',
    no_start: 'Клипа нет. На табло записали только итог без времени старта.',
    unavailable: 'Запись схватки недоступна для нарезки.',
  };
  const warning = ['no_stream', 'offline', 'recording_off', 'unavailable'].includes(bout.clipStatus);
  return (
    <p role="status" className={`text-sm ${warning ? 'text-studio-warning' : 'text-studio-label'}`}>
      {messages[bout.clipStatus] ?? 'Статус нарезки неизвестен.'}
    </p>
  );
}

function isValidScore(value: string) {
  return /^\d+$/.test(value) && Number(value) <= 2147483647;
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
  const hint = useId();
  const validRed = isValidScore(red);
  const validBlue = isValidScore(blue);
  const valid = validRed && validBlue;
  const changed = score.redScore !== bout.redScore || score.blueScore !== bout.blueScore;
  const send = (kind: Action['kind']) => onAction({
    kind, revision: bout.revision, ...((kind === 'score' || kind === 'finish') && score),
  });

  return (
    <form aria-label="Счёт схватки" className="studio-score-form studio-panel space-y-4 rounded-xl border border-studio-line bg-studio-panel p-4 sm:p-5" onSubmit={(event) => {
      event.preventDefault();
      if (bout.status === 'live' && valid && changed && !busy) send('score');
    }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium text-studio-title">{boutLabel(bout)}</h2>
        <span className={bout.status === 'live' ? 'text-sm font-semibold max-lg:text-emerald-400 lg:text-studio-success' : 'text-sm text-studio-muted'}>
          {BOUT_STATUS_LABELS[bout.status] ?? BOUT_STATUS_LABELS.waiting}
        </span>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="studio-score-inputs grid grid-cols-2 gap-3">
          <label className="min-w-0 space-y-1.5 text-sm font-medium text-studio-red">
            <span className="block break-words">Красный{bout.redLastName ? ` · ${bout.redLastName}` : ''}</span>
            <input aria-label="Счёт красного" aria-invalid={!validRed} aria-describedby={validRed ? undefined : hint}
              inputMode="numeric" maxLength={10} value={red} onChange={(event) => setRed(event.target.value)} disabled={bout.status === 'finished'} className={`${selectClass} border-rose-900/70 text-center text-2xl tabular-nums`} />
          </label>
          <label className="min-w-0 space-y-1.5 text-sm font-medium text-studio-blue">
            <span className="block break-words">Синий{bout.blueLastName ? ` · ${bout.blueLastName}` : ''}</span>
            <input aria-label="Счёт синего" aria-invalid={!validBlue} aria-describedby={validBlue ? undefined : hint}
              inputMode="numeric" maxLength={10} value={blue} onChange={(event) => setBlue(event.target.value)} disabled={bout.status === 'finished'} className={`${selectClass} border-sky-900/70 text-center text-2xl tabular-nums`} />
          </label>
        </div>
        {!valid && <p id={hint} role="alert" className="text-sm text-studio-red">Введите целый неотрицательный счёт для обоих участников.</p>}
        {(bout.status !== 'waiting' || canStart) && <ClipStatus bout={bout} />}
        <div className="flex flex-wrap gap-2">
          {canStart && bout.status === 'waiting' && <button className={primaryButton} type="button" onClick={() => send('start')}>Начать схватку</button>}
          {bout.status === 'live' && <button className={primaryButton} type="submit" disabled={!valid || !changed}>Сохранить счёт</button>}
          {bout.status !== 'finished' && <button className={buttonClass} type="button" disabled={!valid} onClick={() => send('finish')}>
            {bout.status === 'waiting' ? 'Записать итог' : 'Завершить схватку'}
          </button>}
          <button className={buttonClass} type="button" disabled={!bout.canUndo} onClick={() => send('undo')}>Отменить последнее действие</button>
        </div>
      </fieldset>
      {busy && <p role="status" className="text-sm text-studio-muted">Сохраняем действие…</p>}
      {error && <p role="alert" className="text-sm text-studio-red">{error}</p>}
    </form>
  );
}

function EventDesk({ event, initialVenue }: { event: StudioEvent; initialVenue?: string }) {
  const client = useQueryClient();
  const [venueId, setVenueId] = useState(initialVenue);
  const [boutId, setBoutId] = useState<string>();
  const activeRow = useRef<HTMLButtonElement>(null);
  // У прежних турниров источник определяется профилем. Явный выбор действует на одном ковре.
  const manual = event.venues.filter(({ scoreSource }) => scoreSource === 'manual'
    || ((!scoreSource || scoreSource === 'legacy') && !event.secretaryEnabled));
  const venue = manual.find(({ id }) => id === venueId)
    ?? manual.find(({ bouts }) => bouts.some(({ status }) => status === 'live')) ?? manual[0];
  const bout = venue?.bouts.find(({ id }) => id === boutId)
    ?? venue?.bouts.find(({ status }) => status === 'live')
    ?? venue?.bouts.find(({ status }) => status === 'waiting') ?? venue?.bouts[0];

  useEffect(() => {
    const row = activeRow.current;
    const list = row?.closest('ol');
    if (!row || !list) return;
    const resize = new ResizeObserver(() => {
      const top = row.offsetTop;
      if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2;
      }
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [bout?.id]);

  function chooseBout(id: string) {
    // Автовыбор живого ковра при обновлении не должен сбрасывать выбранную пару.
    setVenueId(venue?.id);
    setBoutId(id);
  }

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
    <section className="studio-score-event space-y-4">
      <div className="studio-score-links flex flex-wrap items-center justify-between gap-3">
        <h2 className="mr-auto text-lg font-semibold text-studio-title">{event.title || 'Турнир без названия'}</h2>
        <Link href={organizerUrl(event.id)} prefetch={false}
          className="hidden text-sm text-studio-label max-lg:hover:text-white lg:hover:text-studio-primary lg:inline-flex">Управление турниром</Link>
        {event.isPublished && <Link href={scoreboardUrl(event.id)} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-sm text-studio-label max-lg:hover:text-white lg:hover:text-studio-primary">
          Табло для зрителей <ArrowSquareOut size={16} />
        </Link>}
      </div>
      <div className="studio-score-controls flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm text-studio-label">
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
        <Link href={secretaryUrl(event.id)} className={event.secretaryEnabled ? primaryButton : buttonClass}>
          {event.secretaryEnabled ? 'Открыть пульт «Секретарь»' : 'Секретарь'}
        </Link>
      </div>
      {eventAction.isError && <p role="alert" className="text-sm text-studio-red">{eventAction.error.message}</p>}
      {!event.venues.length && <p className="text-sm text-studio-muted">У турнира пока нет ковров.</p>}
      {manual.length < event.venues.length && <p className="text-sm text-studio-label">
        {manual.length ? 'Здесь доступны ковры с ручным вводом.' : 'Ручной ввод отключён на всех коврах.'}{' '}
        <Link className="underline" href={`${organizerUrl(event.id)}?step=4`}>Настроить источники счёта</Link>
      </p>}
      {manual.length > 0 && <>
        <div role="group" className="studio-score-mats flex flex-wrap gap-2" aria-label="Ковры">
          {manual.map((item) => <button key={item.id} type="button" aria-pressed={venue?.id === item.id}
            className={`${buttonClass} aria-pressed:border-studio-primary max-lg:aria-pressed:bg-brand/10 lg:aria-pressed:bg-studio-soft`} onClick={() => {
              setVenueId(item.id);
              setBoutId(undefined);
            }}>
            {item.name || `Ковёр ${item.number}`}
          </button>)}
        </div>
        {venue && !bout && <p className="text-sm text-studio-muted">На этом ковре пока нет схваток.</p>}
        {bout && venue && <div className="studio-score-desk space-y-4 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-5 lg:space-y-0">
          <label className="block space-y-1.5 text-sm text-studio-label lg:hidden">
            <span>Схватка</span>
            <select className={selectClass} value={bout.id} onChange={(event) => chooseBout(event.target.value)}>
              {venue.bouts.map((item) => <option key={item.id} value={item.id}>
                {boutLabel(item)} · {BOUT_STATUS_LABELS[item.status] ?? BOUT_STATUS_LABELS.waiting}
              </option>)}
            </select>
          </label>
          <div className="studio-score-queue hidden min-w-0 overflow-hidden rounded-xl border border-studio-line lg:block">
            <h3 className="bg-studio-panel px-4 py-3 text-sm font-medium">
              {venue.name || `Ковёр ${venue.number}`} · Схватки ({venue.bouts.length})
            </h3>
            <ol aria-label="Схватки ковра" className="relative max-h-[55dvh] divide-y divide-studio-line overflow-y-auto">
              {venue.bouts.map(item => <li key={item.id}>
                <button type="button" aria-pressed={item.id === bout.id} onClick={() => chooseBout(item.id)}
                  ref={item.id === bout.id ? activeRow : undefined}
                  className="w-full border-l-2 border-transparent px-4 py-3 text-left text-sm max-lg:hover:bg-white/5 lg:hover:bg-studio-soft
                    focus-visible:outline-offset-[-2px] max-lg:aria-pressed:border-[#f7d155] lg:aria-pressed:border-studio-primary max-lg:aria-pressed:bg-white/10 lg:aria-pressed:bg-studio-soft">
                  <span className="block font-medium">{boutLabel(item)}</span>
                  <span className={item.status === 'live' ? 'max-lg:text-emerald-400 lg:text-studio-success' : 'text-studio-muted'}>
                    {BOUT_STATUS_LABELS[item.status] ?? BOUT_STATUS_LABELS.waiting}
                    {item.status !== 'waiting' && ` · ${boutScoreText(item)}`}
                  </span>
                  {item.status === 'finished' && <BoutResult bout={item} className="mt-1 !justify-start" />}
                </button>
              </li>)}
            </ol>
          </div>
          <ScoreEditor key={`${bout.id}:${bout.revision}`} bout={bout}
            canStart={event.isPublished && event.status !== 'finished'} busy={action.isPending || eventAction.isPending}
            error={action.variables?.id === bout.id ? action.error?.message : undefined}
            onAction={(data) => {
              setVenueId(venue.id);
              setBoutId(bout.id);
              action.mutate({ id: bout.id, data });
            }} />
        </div>}
      </>}
    </section>
  );
}

export default function StudioScoreboardPage({ searchParams }: { searchParams?: { eventId?: string; venueId?: string } }) {
  const [selectedId, setSelectedId] = useState(searchParams?.eventId);
  const events = useInfiniteQuery({
    queryKey: ['studio-scoreboard-events'],
    queryFn: ({ pageParam }) => api.get<ApiSchemas['StudioEventsDto']>(pageParam ? `${eventsUrl}?cursor=${encodeURIComponent(pageParam)}` : eventsUrl),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const choices = events.data?.pages.flatMap(({ items }) => items) ?? [];
  const eventId = selectedId || choices[0]?.id;
  const event = useQuery({
    queryKey: ['studio-scoreboard', eventId],
    queryFn: () => api.get<StudioEvent>(`${eventsUrl}/${encodeURIComponent(eventId!)}`),
    enabled: Boolean(eventId),
    refetchInterval: 15_000,
  });

  return (
    <DashboardLayout>
      <div className="studio-scoreboard mx-auto max-w-[820px] space-y-5 px-4 py-4 sm:px-6 sm:py-8 lg:max-w-6xl [overflow-wrap:anywhere]">
        <Link href="/dashboard/events" className="inline-flex items-center gap-2 max-sm:min-h-11 text-sm text-studio-muted hover:text-studio-title">
          <ArrowLeft size={16} /> Турниры
        </Link>
        <div>
          <p className="catalog-kicker hidden lg:block">Студия</p>
          <h1 className="text-xl font-semibold max-lg:text-zinc-50 lg:text-studio-title">Ведение счёта</h1>
        </div>
        {events.isPending && <p role="status" className="text-sm text-studio-muted">Загружаем турниры…</p>}
        {events.isError && <p role="alert" className="text-sm text-studio-red">{events.error.message}</p>}
        {events.isSuccess && choices.length === 0 && <p className="text-sm text-studio-muted">Пока нет доступных турниров.</p>}
        {choices.length > 0 && <label className="studio-event-picker block space-y-1.5 text-sm text-studio-label">
          <span>Турнир</span>
          <select className={selectClass} value={eventId} onChange={(event) => setSelectedId(event.target.value)}>
            {eventId && !choices.some(({ id }) => id === eventId) && (
              <option value={eventId}>{event.data?.title ?? 'Выбранный турнир'}</option>
            )}
            {choices.map(({ id, title, isPublished }) => <option key={id} value={id}>{title || 'Турнир без названия'}{isPublished ? '' : ' · Черновик'}</option>)}
          </select>
        </label>}
        {events.hasNextPage && <button className={buttonClass} type="button" disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
        {eventId && event.isPending && <p role="status" className="text-sm text-studio-muted">Загружаем схватки…</p>}
        {event.isError && <p role="alert" className="text-sm text-studio-red">{event.error.message}</p>}
        {event.data && !event.isError && <EventDesk key={event.data.id} event={event.data}
          initialVenue={eventId === searchParams?.eventId ? searchParams?.venueId : undefined} />}
      </div>
    </DashboardLayout>
  );
}
