'use client';

import { createRef, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MobileSheet } from './MobileSheet';
import { ArrowsOut, CaretLeft, ChatCircle, SpeakerHigh, SpeakerSlash, SquaresFour, X } from '@phosphor-icons/react';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { ApiRequestError, api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { ordered } from '@/lib/viewer-layout';
import { venueBout } from '@/lib/venue-bout';
import { liveChat, venueViewMode } from '@/lib/bout-media';
import { latestTiming } from '@/lib/timing';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';
import { BoutReplays } from './BoutReplays';
import { Chat } from './Chat';
import { MatMirror, type MatPlayerHandle } from './MatPlayer';
import { VenueVideo } from './VenueVideo';
import { OfficialsClock, TimingOverlay } from './TimingOverlay';
import styles from './TournamentMultiview.module.css';

type Venue = ApiSchemas['EventVenueDto'];
type Bout = ApiSchemas['PublicScoreboardBoutDto'];
const control = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold disabled:opacity-40';
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
const channel = (venue: Venue) => JSON.stringify([venue.id, venue.hlsUrl, venue.quad]);
const venueName = (venue: Venue) => venue.name || `Ковёр ${venue.number}`;
const waitingForVideo = <p className="grid h-full place-items-center text-center text-xs text-zinc-400">Ожидаем видео с ковра…</p>;

function videoSources(venues: Venue[]) {
  const sources = new Map<string, { first: string; player: RefObject<MatPlayerHandle> }>();
  for (const { id, hlsUrl } of venues) {
    // Учитываем полный адрес с доменом CDN, путём доступа и параметрами.
    if (hlsUrl && !sources.has(hlsUrl)) sources.set(hlsUrl, { first: id, player: createRef() });
  }
  return sources;
}

function venueInfo(venue: Venue, bouts: Bout[]) {
  const bout = venueBout(venue, bouts);
  const names = bout && boutLastNames(bout);
  return {
    bout,
    id: bout?.id,
    score: bout && boutScoreText(bout),
    red: names?.red,
    blue: names?.blue,
    waiting: bouts.filter(item => item.status === 'waiting' && item.id !== bout?.id),
  };
}

function VenueScore({ info, loading }: { info: ReturnType<typeof venueInfo>; loading: boolean }) {
  const { bout, score, red, blue } = info;
  return bout ? (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 text-center">
      <span className="break-words font-semibold text-rose-200">
        {red && <small className={styles.corner}>Красный угол</small>}<span>{red || 'Красный'}</span>
      </span>
      <strong className="whitespace-nowrap tabular-nums"
        aria-label={bout.victoryMethod === 'walkover' ? undefined : `Счёт ${score}`}>{score}</strong>
      <span className="break-words font-semibold text-sky-200">
        {blue && <small className={styles.corner}>Синий угол</small>}<span>{blue || 'Синий'}</span>
      </span>
      <BoutResult bout={bout} className="col-span-3" />
    </div>
  ) : <p className="text-center text-sm text-zinc-400">{loading ? 'Загружаем счёт…' : 'Сейчас схватки нет'}</p>;
}

interface Props {
  eventId: string;
  phone?: boolean;
  mini?: 'posters' | 'bouts';
  onClose?: () => void;
}

export function TournamentMultiview({ eventId, phone, mini, onClose }: Props) {
  const parent = `/events/${encodeURIComponent(eventId)}`;
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public${parent}`),
    refetchInterval: 5_000,
    retry: retryRateLimitedRead,
  });
  const { bouts, snapshot, timelines } = usePublicScoreboard(eventId);
  const [selected, setSelected] = useState<string>();
  const [lastChannel, setLastChannel] = useState<string>();
  const [audible, setAudible] = useState<string>();
  const [replay, setReplay] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const [atBottom, setAtBottom] = useState(false);
  const missing = unavailable(event.error) || unavailable(snapshot.error);
  const layout = event.data?.multiviewLayout;
  const venues = ordered(missing ? [] : event.data?.venues ?? [], layout?.tiles.map(tile => tile.id), venue => venue.id);
  const positions = new Map(layout?.tiles.map(tile => [tile.id, tile.score]));
  const active = venues.find(v => v.id === selected) ?? venues.find(v => v.hlsUrl) ?? venues[0];
  const activeChannel = active && channel(active);
  const focus = expanded && active?.id === selected;
  const visible = (focus || mini) && active ? [active] : venues;
  const sources = useMemo(() => videoSources(visible), [visible]);
  const chat = liveChat(active?.hlsUrl ?? null);
  const hasChat = Boolean(chat);
  const showChat = chatOpen && chat && !mini;
  const venueIds = new Map(venues.map(venue => [venue.number, venue.id]));
  const byVenue = new Map<string, Bout[]>();
  bouts.forEach(bout => {
    const id = bout.venueId ?? venueIds.get(bout.venueNumber);
    if (!id) return;
    const group = byVenue.get(id);
    if (group) group.push(bout);
    else byVenue.set(id, [bout]);
  });
  const info = (venue: Venue) => venueInfo(venue, byVenue.get(venue.id) ?? []);
  const timedVideo = (venue: Venue) => venue.hlsUrl && latestTiming(timelines?.get(venue.id));
  const summary = (venue: Venue) => timedVideo(venue) ? 'Эфир'
    : info(venue).score ?? (venue.hlsUrl ? 'Эфир' : 'Без видео');
  const details = active && info(active);
  const silent = mini === 'bouts';

  useEffect(() => {
    if (!mini) setLastChannel(activeChannel);
    if (mini || !hasChat) setChatOpen(false);
    // В ленте схваток звук принадлежит активной карточке.
    if (silent || audible !== activeChannel) setAudible(undefined);
  }, [mini, silent, hasChat, activeChannel, audible]);

  // Пока зритель листает ленту, организатор может сменить поток того же ковра.
  const ended = !active?.hlsUrl || activeChannel !== lastChannel;
  useEffect(() => {
    if (mini && ended) onClose?.();
  }, [mini, ended, onClose]);
  if (mini && ended) return null;

  function canExpand(venue: Venue) {
    return selected === venue.id && (focus || phone || !venue.hlsUrl || audible === channel(venue));
  }

  function select(venue: Venue) {
    setReplay(undefined);
    if (canExpand(venue)) setExpanded(!focus);
    else {
      setSelected(venue.id);
      setAudible(venue.hlsUrl ? channel(venue) : undefined);
    }
  }

  const queue = !mini && details && <>
    <h3 className="mt-4 text-sm font-semibold">Дальше на ковре · {details.waiting.length}</h3>
    <ul className="mt-1 divide-y">
      {details.waiting.map(bout => <li key={bout.id}>
        <Link prefetch={false} href={`${parent}?boutId=${encodeURIComponent(bout.id)}`}
          className="block rounded-xl px-2 py-3 text-sm [overflow-wrap:anywhere]">
          {bout.redLastName ?? 'Красный'} — {bout.blueLastName ?? 'Синий'}
        </Link>
      </li>)}
    </ul>
  </>;
  return (
    <div role={mini ? 'complementary' : 'main'} aria-label={mini ? 'Мини-плеер эфира' : 'Мультивью'}
      data-multiview={!mini && phone ? '' : undefined}
      data-mini-view={mini} data-bottom={mini && atBottom ? '' : undefined}
      className={mini ? styles.mini : `viewer-page ${styles.screen} ${phone ? styles.phone : ''}`}>
      <div className={styles.content} data-panel={mini ? undefined : layout?.panel}
        data-split={!phone && !mini && !showChat && active ? '' : undefined}>
        {!mini && <nav aria-label="Разделы турнира" className={styles.toolbar}>
          <Link prefetch={false} href={`${parent}?feed=1`} className={control}><CaretLeft size={16} /> К схваткам</Link>
          <Link prefetch={false} href={`${parent}/scoreboard`} className={control}>Табло</Link>
          <Link prefetch={false} href={`${parent}?feed=score`} className={control}>Только счёт</Link>
          {focus && <button className={control} aria-label="К сетке ковров" onClick={() => setExpanded(false)}>
            <SquaresFour size={18} /><span className="hidden sm:inline">К сетке ковров</span>
          </button>}
          {active && <button className={`${control} lg:hidden`} onClick={() => setSchedule(true)}>Дальше</button>}
          {active && <button className={`${control} ml-auto`} disabled={!chat} aria-expanded={!!showChat}
            aria-label={`Чат · ${venueName(active)}`} onClick={() => setChatOpen(!chatOpen)}>
            <ChatCircle size={21} /><span className="hidden sm:inline">Чат</span>
          </button>}
        </nav>}
        {!mini && <header className={styles.title}>
          <p className="font-mono text-xs font-bold uppercase">Мультивью</p>
          <h1 className="break-words text-xl font-bold sm:text-3xl">{(!missing && event.data?.title) || 'Ковры турнира'}</h1>
          {venues.length > 1 && !focus && <p className="mt-1 text-sm">
            {phone ? 'Коснитесь ковра, чтобы включить звук. Ещё раз — чтобы развернуть.'
              : 'Нажмите на ковёр, чтобы включить звук. Нажмите ещё раз, чтобы развернуть.'}
          </p>}
        </header>}
        {missing ? <p role="status">Турнир недоступен.</p>
          : !event.data ? <p role="status">{event.isError ? 'Не удалось загрузить ковры. Пробуем снова…' : 'Загружаем ковры…'}</p>
          : !venues.length ? <p role="status">У турнира пока нет ковров.</p> : null}
        {!mini && !missing && (snapshot.isError || (event.isError && event.data)) && <p role="status" className="text-sm">Восстанавливаем связь с турниром…</p>}
        <div ref={grid} className={styles.grid} data-count={visible.length}
          data-preset={visible.length > 1 ? layout?.preset : undefined}>
          {visible.map(venue => {
            const name = venueName(venue);
            const sound = audible === channel(venue) && Boolean(venue.hlsUrl) && !silent && !replay;
            const source = venue.hlsUrl ? sources.get(venue.hlsUrl) : undefined;
            const primary = source?.first === venue.id;
            const playSound = !silent && !replay && audible === activeChannel && active?.hlsUrl === venue.hlsUrl;
            const score = info(venue);
            const timeline = timelines?.get(venue.id);
            const position = positions.get(venue.id);
            const label = `${focus ? 'К сетке ковров' : canExpand(venue) ? 'Развернуть ковёр' : 'Выбрать ковёр'} · ${name}`;
            // При развороте любой четверти React сохраняет плеер по ключу потока.
            const key = primary ? `player:${venue.hlsUrl}` : JSON.stringify([venue.id, venue.hlsUrl]);
            return <section key={key} aria-label={name} aria-current={active === venue || undefined}
              data-score={mini || !venue.hlsUrl ? undefined : position}
              className={`${styles.tile} ${active === venue ? 'border-white' : 'border-zinc-800'}`}>
              <div className={styles.bar}>
                {mini ? <button className="mr-auto min-h-11 min-w-0 truncate pl-2 text-sm font-semibold"
                  aria-label={atBottom ? 'Перенести мини-плеер вверх' : 'Перенести мини-плеер вниз'}
                  onClick={() => setAtBottom(!atBottom)}>{name} {atBottom ? '↑' : '↓'}</button>
                  : <h2 className="mr-auto min-w-0 truncate pl-2 text-sm font-semibold">{name}</h2>}
                {venue.hlsUrl && !silent && <button aria-label={`${sound ? 'Выключить' : 'Включить'} звук · ${name}`} aria-pressed={sound}
                  className={control} onClick={() => {
                    setReplay(undefined);
                    setSelected(venue.id);
                    setAudible(sound ? undefined : channel(venue));
                  }}>
                  {sound ? <SpeakerHigh size={19} /> : <SpeakerSlash size={19} />}
                </button>}
                {mini ? <button className={control} aria-label="Закрыть мини-плеер" onClick={onClose}><X size={19} /></button>
                  : !focus && <button aria-label={`Развернуть · ${name}`} className={control}
                    onClick={() => { setExpanded(true); setSelected(venue.id); if (!sound) setAudible(undefined); }}>
                    <ArrowsOut size={18} />
                  </button>}
              </div>
              {venue.hlsUrl && source ? <div className={styles.video}>
                {primary ? <VenueVideo playerRef={source.player} src={venue.hlsUrl} viewMode={venueViewMode(venue.quad)} active
                  volume={playSound ? 1 : 0}
                  onMutedFallback={() => { if (playSound) setAudible(undefined); }}
                  fallback={waitingForVideo} />
                  : <MatMirror player={source.player} viewMode={venueViewMode(venue.quad)} fallback={waitingForVideo} />}
                {mini ? <Link prefetch={false} href={`${parent}/multiview`} className={styles.back}>Вернуться в эфир</Link>
                  : <button className="absolute inset-0 w-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                    aria-label={label} onClick={() => select(venue)} />}
                {timeline && <TimingOverlay key={venue.id}
                  timeline={timeline} player={source.player} venueName={name} bottom={phone || position === 'overlayBottom'} />}
              </div> : <div className={styles.noVideo}>
                <span className="text-xs text-zinc-400">Ковёр без видео</span>
                <VenueScore info={score} loading={snapshot.isPending} />
                {score.id && <OfficialsClock timeline={timeline} boutId={score.id} />}
                <button className="absolute inset-0 w-full" aria-label={label} onClick={() => select(venue)} />
              </div>}
              {!mini && venue.hlsUrl && !timedVideo(venue) && position !== 'hidden' && <div className={styles.score}><VenueScore info={score} loading={snapshot.isPending} /></div>}
            </section>;
          })}
        </div>
        {!mini && active && details && <section className={styles.details} aria-label="Выбранный ковёр">
          {!phone && venues.length > 1 && <div className={styles.picker}>
            {venues.map(venue => <button key={venue.id} type="button" className={`${control} min-w-0 flex-col py-2`}
              aria-label={`Показать схватки · ${venueName(venue)}`} aria-pressed={venue === active}
              onClick={() => {
                setSelected(venue.id);
                setAudible(audible && venue.hlsUrl ? channel(venue) : undefined);
              }}>
              <span className="max-w-full truncate">{venueName(venue)}</span>
              <span className="text-xs">{summary(venue)}</span>
            </button>)}
          </div>}
          <h2 className="font-semibold">{venueName(active)}</h2>
          {!timedVideo(active) && <div className="mt-2 text-base [&_strong]:text-2xl"><VenueScore info={details} loading={snapshot.isPending} /></div>}
          {details.waiting.length === 1 && <p className={`${styles.compact} mt-2 text-sm`}>Дальше на ковре · {details.waiting[0].redLastName ?? 'Красный'} — {details.waiting[0].blueLastName ?? 'Синий'}</p>}
          {details.waiting.length > 1 && <p className={`${styles.compact} mt-2 text-sm`}>Схваток в ожидании: {details.waiting.length}</p>}
          <div className="mt-2 flex flex-wrap gap-1">
            {details.id && <Link prefetch={false} className={control} href={`${parent}?boutId=${encodeURIComponent(details.id)}`}>Карточка схватки</Link>}
            <Link prefetch={false} className={control} href={`${parent}?venueNumber=${active.number}`}>Схватки этого ковра</Link>
          </div>
          {!phone && !!details.waiting.length && <div className={styles.queue}>{queue}</div>}
          {focus && venues.length > 1 && <div className={`${styles.compact} mt-2 flex flex-wrap gap-2`}>
            {venues.filter(v => v !== active).map(v => <button key={v.id} className={control}
              onClick={() => select(v)}>{venueName(v)} · {summary(v)}</button>)}
          </div>}
        </section>}
        {!mini && !missing && event.data?.id === eventId && venues.some(v => v.hlsUrl) &&
          <BoutReplays key={eventId} eventId={eventId} venues={venues} live={grid}
            selectedId={replay} onSelect={setReplay} />}
      </div>
      {schedule && !mini && active && details && <MobileSheet title="На ковре" onClose={() => setSchedule(false)}>
        <div className={styles.schedule}>
          {venues.length > 1 && <select className="catalog-select" aria-label="Ковёр" value={active.id}
            onChange={event => {
              const next = venues.find(v => v.id === event.target.value);
              if (!next) return;
              setSelected(next.id);
              setAudible(audible && next.hlsUrl ? channel(next) : undefined);
            }}>
            {venues.map(v => <option key={v.id} value={v.id}>{venueName(v)}</option>)}
          </select>}
          <VenueScore info={details} loading={snapshot.isPending} />
          {details.waiting.length ? queue : <p className="catalog-note">Следующих схваток пока нет.</p>}
          <Link className="catalog-link" prefetch={false} href={`${parent}?tab=schedule`}>Всё расписание</Link>
        </div>
      </MobileSheet>}
      {showChat && <aside aria-label="Чат эфира" className={styles.chat}>
        <div className="flex items-center justify-between pl-3 font-semibold">
          <span className="truncate">Чат · {venueName(active)}</span>
          <button className={control} aria-label="Закрыть чат" onClick={() => setChatOpen(false)}><X size={19} /></button>
        </div>
        <div className="min-h-0 flex-1">
          <Chat key={active.hlsUrl} {...chat} onAccessChanged={() => void event.refetch()} />
        </div>
      </aside>}
    </div>
  );
}
