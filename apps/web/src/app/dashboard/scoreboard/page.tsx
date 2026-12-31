'use client';

import Link from 'next/link';
import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowSquareOut } from '@phosphor-icons/react';
import { FormLoading } from '@/components/FormLoading';
import { BoutResult, boutScoreText } from '@/components/BoutResult';
import { DeskPicker } from '@/components/dashboard/DeskPicker';
import { useStudioOffline } from '@/components/dashboard/useStudioOffline';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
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
const buttonClass = 'studio-button rounded-lg border border-studio-control px-4 py-2.5 text-sm font-medium hover:border-studio-primary disabled:opacity-40';
const primaryButton = 'studio-action rounded-lg bg-studio-primary px-4 py-2.5 text-sm font-medium text-white hover:bg-studio-primary-hover disabled:opacity-40';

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
          <input type="number" min={1} max={2147483} className="mt-1 block rounded border bg-transparent p-2" value={duration}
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
    partial: 'В клипе только начало схватки до обрыва записи. Итоговый счёт сохранён.',
    no_start: 'Клипа нет. На табло записали только итог без времени старта.',
    unavailable: 'Запись схватки недоступна для нарезки.',
  };
  const warning = ['no_stream', 'offline', 'recording_off', 'partial', 'unavailable'].includes(bout.clipStatus);
  return (
    <p role="status" className={`text-sm ${warning ? 'text-studio-warning' : 'text-studio-label'}`}>
      {messages[bout.clipStatus] ?? 'Статус нарезки неизвестен.'}
    </p>
  );
}

function isValidScore(value: string) {
  return /^\d+$/.test(value) && Number(value) <= 2147483647;
}

function CornerInput({ side, name, value, setValue, finished, busy, hint }: {
  side: 'red' | 'blue'; name: string | null; value: string; setValue: (value: string) => void;
  finished: boolean; busy: boolean; hint: string;
}) {
  const corner = side === 'red' ? 'Красный' : 'Синий';
  const label = side === 'red' ? 'Счёт красного' : 'Счёт синего';
  const valid = isValidScore(value);
  return <div className="studio-score-side" data-corner={side}>
    <label>
      <span>{name || corner}</span>
      <input aria-label={label} aria-invalid={!valid} aria-describedby={valid ? undefined : hint}
        style={{ '--digits': Math.max(value.length, 1) } as CSSProperties}
        inputMode="numeric" maxLength={10} value={value} readOnly={busy || finished}
        onFocus={e => e.currentTarget.select()} onChange={event => setValue(event.target.value)} />
    </label>
    {!finished && <div>
      {[-1, 1].map(delta => {
        const next = String(Number(value) + delta);
        const blocked = busy || !valid || !isValidScore(next);
        return <button key={delta} type="button" aria-disabled={blocked}
          aria-label={corner + ' · ' + (delta === 1 ? 'плюс один' : 'минус один')}
          onClick={() => { if (!blocked) setValue(next); }}>{delta === 1 ? '+' : '−'}</button>;
      })}
    </div>}
  </div>;
}

function ScoreEditor({ bout, canStart, busy, offline, error, onAction }: {
  bout: StudioBout;
  canStart: boolean;
  busy: boolean;
  offline: boolean;
  error?: string;
  onAction: (action: Action) => void;
}) {
  // Черновик привязан к версии счёта. При обновлении меняются значения,
  // но не сами DOM-узлы ввода и кнопки под пальцем.
  const [draft, setDraft] = useState<{ revision: number; red: string; blue: string }>();
  const { red, blue } = draft?.revision === bout.revision ? draft :
    { red: String(bout.redScore), blue: String(bout.blueScore) };
  const score = { redScore: Number(red), blueScore: Number(blue) };
  const hint = useId();
  if (bout.waitingForArena) return <p role="status" className="text-sm text-studio-label">
    Ждём состав пары из Arena. Когда появятся оба участника, можно будет начать схватку или записать итог.
  </p>;
  const validRed = isValidScore(red);
  const validBlue = isValidScore(blue);
  const valid = validRed && validBlue;
  const changed = score.redScore !== bout.redScore || score.blueScore !== bout.blueScore;
  const send = (kind: Action['kind']) => !busy && onAction({
    kind, revision: bout.revision, ...((kind === 'score' || kind === 'finish') && score),
  });

  return (
    <form aria-label="Счёт схватки" className="studio-score-form" onSubmit={(event) => {
      event.preventDefault();
      if (bout.status === 'live' && valid && changed && !busy) send('score');
    }}>
      <div className="studio-score-head">
        <h2>Схватка</h2>
        <span className="studio-meta" data-live={bout.status === 'live'}>
          {BOUT_STATUS_LABELS[bout.status] ?? BOUT_STATUS_LABELS.waiting}
        </span>
      </div>
      <fieldset disabled={busy} aria-busy={busy} className="min-w-0">
        {bout.clock && <PeriodClock key={bout.clock.durationSeconds} clock={bout.clock} revision={bout.revision} onAction={onAction} />}
        <div className="studio-score-inputs">
          <CornerInput side="red" name={bout.redLastName} value={red} busy={busy} hint={hint}
            finished={bout.status === 'finished'} setValue={value => setDraft({ revision: bout.revision, red: value, blue })} />
          <CornerInput side="blue" name={bout.blueLastName} value={blue} busy={busy} hint={hint}
            finished={bout.status === 'finished'} setValue={value => setDraft({ revision: bout.revision, red, blue: value })} />
        </div>
        {!valid && <p id={hint} role="alert" className="text-sm text-studio-red">
          Введите целый неотрицательный счёт для обоих участников.
        </p>}
        <div className="studio-score-actions">
          {canStart && bout.status === 'waiting' && <button className={primaryButton} type="button"
            aria-disabled={busy} onClick={() => send('start')}>Начать схватку</button>}
          {bout.status === 'live' && <button className={primaryButton} type="submit"
            aria-disabled={!valid || !changed || busy}>Сохранить счёт</button>}
          <button className={buttonClass} type="button" aria-disabled={!bout.canUndo || busy}
            onClick={() => { if (bout.canUndo) send('undo'); }}>Отменить последнее действие</button>
        </div>
        {(bout.status !== 'waiting' || canStart) && <ClipStatus bout={bout} />}
        {bout.status !== 'finished' && <button className={buttonClass + ' studio-score-finish'} type="button"
          aria-disabled={!valid || busy} onClick={() => { if (valid) send('finish'); }}>
          {bout.status === 'waiting' ? 'Записать итог' : 'Завершить схватку'}
        </button>}
      </fieldset>
      <p role="status" className="studio-score-feedback text-sm text-studio-muted">
        {offline ? 'Нет связи. Ввод заблокирован до обновления счёта.' : busy ? 'Сохраняем действие…' :
          changed && valid && bout.status === 'live' ? 'Счёт ещё не сохранён' : ''}
      </p>
      {error && <p role="alert" className="text-sm text-studio-red">{error}</p>}
    </form>
  );
}

function EventDesk({ event, initialVenue, refetch }: {
  event: StudioEvent;
  initialVenue?: string;
  refetch: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const offline = useStudioOffline(refetch);
  const confirm = useStudioConfirm(offline ? 'offline' : event.status);
  const sending = useRef(false);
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
    networkMode: 'always',
    mutationFn: (command: 'start' | 'finish') => api.post<ApiSchemas['StudioEventDto']>(`${eventUrl}/${command}`),
    onSuccess: (updated) => client.setQueryData<StudioEvent>(queryKey, (current) => current && ({ ...current, ...updated })),
    onSettled: async () => {
      try { await client.invalidateQueries({ queryKey }); }
      finally { sending.current = false; }
    },
  });
  const action = useMutation({
    networkMode: 'always',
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
    onSettled: async () => {
      try { await client.invalidateQueries({ queryKey }); }
      finally { sending.current = false; }
    },
  });

  const busy = offline || action.isPending || eventAction.isPending;
  async function changeEvent(kind: 'start' | 'finish') {
    if (busy || sending.current) return;
    if (kind === 'finish' && !await confirm('Завершить турнир? Запустить его повторно нельзя.', 'Завершить турнир')) return;
    sending.current = true;
    eventAction.mutate(kind);
  }

  return (
    <section className="studio-score-event">
      <div className="studio-score-links">
        <p role="status" className="studio-meta" data-live={!offline && event.status === 'live'}>
          <span>{offline ? 'Нет связи' : event.isPublished ? eventStatusLabels[event.status] : 'Черновик'}</span>
          {!offline && event.status === 'live' && event.isPublished && <span aria-hidden>Live</span>}
        </p>
        <Link href={organizerUrl(event.id)} prefetch={false}>К турниру</Link>
        {event.isPublished && <Link href={scoreboardUrl(event.id)} target="_blank" rel="noopener">
          Зрителям <ArrowSquareOut size={16} />
        </Link>}
        <Link href={secretaryUrl(event.id)} className={event.secretaryEnabled ? primaryButton : buttonClass}>
          {event.secretaryEnabled ? 'Открыть пульт «Секретарь»' : 'Секретарь'}
        </Link>
        {event.isPublished && event.status === 'waiting' &&
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void changeEvent('start')}>
            Начать турнир
          </button>}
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
            className={`${buttonClass} aria-pressed:border-studio-primary aria-pressed:bg-studio-soft`} onClick={() => {
              setVenueId(item.id);
              setBoutId(undefined);
            }}>
            {item.name || `Ковёр ${item.number}`}
          </button>)}
        </div>
        {venue && !bout && <p className="text-sm text-studio-muted">На этом ковре пока нет схваток.</p>}
        {bout && venue && <div className="studio-score-desk">
          <DeskPicker className="studio-bout-picker" label="Схватка" value={bout.id} onChange={chooseBout}
            options={venue.bouts.map(item => ({
              id: item.id, text: `${boutLabel(item)} · ${BOUT_STATUS_LABELS[item.status] ?? BOUT_STATUS_LABELS.waiting}`,
            }))} />
          <div className="studio-score-queue">
            <h3 className="bg-studio-panel px-4 py-3 text-sm font-medium">
              {venue.name || `Ковёр ${venue.number}`} · Схватки ({venue.bouts.length})
            </h3>
            <ol aria-label="Схватки ковра" className="relative max-h-[55dvh] divide-y divide-studio-line overflow-y-auto">
              {venue.bouts.map(item => <li key={item.id}>
                <button type="button" aria-pressed={item.id === bout.id} onClick={() => chooseBout(item.id)}
                  ref={item.id === bout.id ? activeRow : undefined}
                  className="w-full border-l-2 border-transparent px-4 py-3 text-left text-sm hover:bg-studio-soft
                    focus-visible:outline-offset-[-2px] aria-pressed:border-studio-primary aria-pressed:bg-studio-soft">
                  <span className="block font-medium">{boutLabel(item)}</span>
                  <span className={item.status === 'live' ? 'text-studio-success' : 'text-studio-muted'}>
                    {BOUT_STATUS_LABELS[item.status] ?? BOUT_STATUS_LABELS.waiting}
                    {item.status !== 'waiting' && ` · ${boutScoreText(item)}`}
                  </span>
                  {item.status === 'finished' && <BoutResult bout={item} className="mt-1 !justify-start" />}
                </button>
              </li>)}
            </ol>
          </div>
          <ScoreEditor key={bout.id} bout={bout} offline={offline}
            canStart={event.isPublished && event.status !== 'finished'} busy={busy}
            error={action.variables?.id === bout.id ? action.error?.message : undefined}
            onAction={(data) => {
              if (busy || sending.current) return;
              sending.current = true;
              setVenueId(venue.id);
              setBoutId(bout.id);
              action.mutate({ id: bout.id, data });
            }} />
        </div>}
      </>}
      {event.isPublished && event.status === 'live' && <div className="studio-score-end">
        <span>{event.title || 'Турнир без названия'}</span>
        <button type="button" className={buttonClass + ' studio-remove'} disabled={busy} onClick={() => void changeEvent('finish')}>
          Завершить турнир
        </button>
      </div>}
    </section>
  );
}

export default function StudioScoreboardPage({ searchParams }: { searchParams?: { eventId?: string; venueId?: string } }) {
  const [selectedId, setSelectedId] = useState(searchParams?.eventId);
  useEffect(() => setSelectedId(searchParams?.eventId), [searchParams?.eventId]);
  const events = useInfiniteQuery({
    queryKey: ['studio-scoreboard-events'],
    queryFn: ({ pageParam }) => api.get<ApiSchemas['StudioEventsDto']>(
      pageParam ? `${eventsUrl}?cursor=${encodeURIComponent(pageParam)}` : eventsUrl,
    ),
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

  const options = choices.map(({ id, title, isPublished }) => ({
    id, text: (title || 'Турнир без названия') + (isPublished ? '' : ' · Черновик'),
  }));
  if (eventId && !options.some(({ id }) => id === eventId)) {
    options.unshift({ id: eventId, text: event.data?.title || 'Выбранный турнир' });
  }

  return (
    <div className="studio-scoreboard">
      <div>
        <Link href="/dashboard/events" className="studio-back"><ArrowLeft size={16} /> Турниры</Link>
        <h1>Табло</h1>
      </div>
      {events.isPending && (events.isPaused ? <p role="status">Ждём подключения к сети…</p>
        : <FormLoading>Загружаем турниры…</FormLoading>)}
      {events.isError && <p role="alert" className="text-sm text-studio-red">
        {events.error.message}{' '}
        <button type="button" className="underline" onClick={() => void events.refetch()}>Повторить</button>
      </p>}
      {events.isSuccess && choices.length === 0 && <p className="text-sm text-studio-muted">Пока нет доступных турниров.</p>}
      {choices.length > 0 && eventId && <DeskPicker label="Турнир" className="studio-event-picker"
        value={eventId} onChange={setSelectedId} options={options} />}
      {events.hasNextPage && <button className={buttonClass} type="button" disabled={events.isFetchingNextPage}
        onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
      {eventId && event.isPending && (event.isPaused ? <p role="status">Ждём подключения к сети…</p>
        : <FormLoading>Загружаем схватки…</FormLoading>)}
      {event.isError && <p role="alert" className="text-sm text-studio-red">
        {event.error.message}{' '}
        <button type="button" className="underline" onClick={() => void event.refetch()}>Повторить</button>
      </p>}
      {event.data && !event.isError && <EventDesk key={event.data.id} event={event.data} refetch={event.refetch}
        initialVenue={eventId === searchParams?.eventId ? searchParams?.venueId : undefined} />}
    </div>
  );
}
