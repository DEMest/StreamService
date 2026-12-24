'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CalendarDots, ChatCircle, SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { ApiRequestError, api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { ordered } from '@/lib/viewer-layout';
import { venueBout } from '@/lib/venue-bout';
import { liveChat } from '@/lib/bout-media';
import { latestTiming } from '@/lib/timing';
import { returnFromReplay } from '@/lib/replay-navigation';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';
import { BoutReplays } from './BoutReplays';
import { Chat } from './Chat';
import { AdBanner } from './AdBanner';
import { useCatalogDesktop } from './catalog/useCatalog';
import { MultiviewPlayer, useMultiview } from './MultiviewPlayer';
import { useTournamentMenu } from './TournamentMenu';
import { OfficialsClock, TimingOverlay } from './TimingOverlay';
import styles from './TournamentMultiview.module.css';

type Detail = ApiSchemas['EventDetailDto'];
type Venue = ApiSchemas['EventVenueDto'];
type Bout = ApiSchemas['PublicScoreboardBoutDto'];
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
const channel = (venue: Venue) => JSON.stringify([venue.id, venue.hlsUrl, venue.quad]);
const venueName = (venue: Venue) => venue.name || `Ковёр ${venue.number}`;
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

export function TournamentMultiview({ eventId, ...props }: Props) {
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<Detail>(`/v1/public/events/${encodeURIComponent(eventId)}`),
    refetchInterval: 5_000,
    retry: retryRateLimitedRead,
  });
  const missing = unavailable(event.error);
  useEffect(() => {
    if (missing && props.mini) props.onClose?.();
  }, [missing, props.mini, props.onClose]);
  if (missing || event.data?.id !== eventId) {
    return props.mini ? null : <p className="viewer-page m-auto p-4" role="status">{missing ? 'Турнир недоступен.'
      : event.isError ? 'Не удалось загрузить ковры. Пробуем снова…' : 'Загружаем ковры…'}</p>;
  }
  return <TournamentPlayer key={eventId} event={event.data} standalone error={event.isError}
    refresh={() => void event.refetch()} {...props} />;
}

type PlayerProps = Omit<Props, 'eventId'> & {
  event: Detail;
  initial?: number;
  standalone?: boolean;
  refresh?: () => void;
  watch?: { orgSlug: string; streamSlug: string; authorName?: string; authLoading: boolean };
  error?: boolean;
};

export function TournamentPlayer({
  event, initial, standalone, refresh, error, phone, mini, onClose, watch,
}: PlayerProps) {
  const parent = `/events/${encodeURIComponent(event.id)}`;
  const desktop = useCatalogDesktop(!!phone);
  const [schedule, setSchedule] = useState<string>();
  const { bouts, snapshot, timelines } = usePublicScoreboard(event.id);
  const missing = unavailable(snapshot.error);
  const layout = event.multiviewLayout;
  const venues = ordered(missing ? [] : event.venues, layout?.tiles.map(tile => tile.id), venue => venue.id);
  const view = useMultiview(venues, {
    desktop, initial, mini, onSelect: venue => { if (schedule) setSchedule(venue.id); },
  });
  const { active, lead, screen, playback, resetFocus } = view;
  const [lastChannel, setLastChannel] = useState<string>();
  const [chatOpen, setChatOpen] = useState<boolean>();
  const [viewers, setViewers] = useState<number>();
  const [fullChat, setFullChat] = useState(false);
  const [atBottom, setAtBottom] = useState(false);
  const activeChannel = active && channel(active);
  const menu = useTournamentMenu(event, {
    desktop, enabled: !!standalone && !mini && (!screen.full || !desktop), section: 'broadcasts',
  });
  const ended = !lead || activeChannel !== lastChannel;
  // Точка входа в комнату не зависит от того, какую камеру смотрит зритель.
  const chat = !missing && (watch ?? event.venues.map(v => liveChat(v.hlsUrl)).find(Boolean));
  const showChat = !!chat && !mini && (screen.full ? fullChat : chatOpen ?? desktop);
  const scheduled = venues.find(v => v.id === schedule);
  const byVenue = new Map<string, Bout[]>();
  const venueIds = new Map(venues.map(venue => [venue.number, venue.id]));
  bouts.forEach(bout => {
    const id = bout.venueId ?? venueIds.get(bout.venueNumber);
    if (!id) return;
    const group = byVenue.get(id) ?? [];
    group.push(bout);
    byVenue.set(id, group);
  });
  const info = (venue: Venue) => venueInfo(venue, byVenue.get(venue.id) ?? []);

  useEffect(() => {
    if (standalone && !mini) {
      resetFocus();
      setSchedule(undefined);
    }
  }, [standalone, mini, resetFocus]);
  useEffect(() => {
    if (!mini) setLastChannel(activeChannel);
    if (mini && ended) onClose?.();
  }, [mini, ended, onClose, activeChannel]);
  useEffect(() => {
    if (!screen.full) setFullChat(false);
  }, [screen.full]);

  if (mini && ended) return null;
  if (missing) return <p role="status">Турнир недоступен.</p>;
  if (!venues.length) return <p role="status">У турнира пока нет ковров.</p>;

  function toggleChat() {
    if (screen.full) setFullChat(!showChat);
    else setChatOpen(!showChat);
  }

  const details = scheduled && info(scheduled);
  const rootClass = mini ? styles.mini : standalone
    ? `viewer-page ${styles.screen} ${phone ? styles.phone : ''}` : styles.embedded;
  return (
    <div role={mini ? 'complementary' : standalone ? 'main' : 'region'}
      aria-label={mini ? 'Мини-плеер эфира' : 'Мультивью'} data-multiview={!mini && phone ? '' : undefined}
      data-mini-view={mini} data-bottom={mini && atBottom ? '' : undefined} className={rootClass}>
      <div className={styles.content} {...menu.gestures}>
        {!screen.full && menu.toolbar}
        {!mini && (snapshot.isError || error) && <p role="status">Восстанавливаем связь с турниром…</p>}
        {mini && active && <div className={styles.bar}>
          <button aria-label={atBottom ? 'Перенести мини-плеер вверх' : 'Перенести мини-плеер вниз'}
            onClick={() => setAtBottom(!atBottom)}>{venueName(active)} {atBottom ? '↑' : '↓'}</button>
          {mini !== 'bouts' && <button aria-label={playback.volume ? 'Выключить звук' : 'Включить звук'}
            onClick={playback.toggleMute}>{playback.volume ? <SpeakerHigh /> : <SpeakerSlash />}</button>}
          <button aria-label="Закрыть мини-плеер" onClick={onClose}><X /></button>
        </div>}
        {lead ? <div ref={screen.frame} className={styles.frame} data-player-full={screen.full || undefined}
          data-chat={showChat || undefined} data-sections={!!menu.sidebar || undefined}>
          {menu.sidebar}
          <MultiviewPlayer view={view} name={venueName} allLabel="Все ковры" preset={layout?.preset}
            menuInset={menu.swipeInset} waiting="Ожидаем видео с ковра…"
            miniLink={mini && <Link prefetch={false} href={`${parent}/multiview`} replace={mini === 'bouts'}
              onClick={mini === 'bouts' ? returnFromReplay : undefined} className={styles.back}>
              Вернуться в эфир
            </Link>}
            renderOverlay={(venue, player) => {
              const timeline = timelines.get(venue.id);
              const position = layout?.tiles.find(tile => tile.id === venue.id)?.score;
              const score = info(venue);
              return <>
                {timeline && <TimingOverlay timeline={timeline} player={player}
                  venueName={venueName(venue)} bottom={position === 'overlayBottom'} />}
                {!mini && score.bout && !latestTiming(timeline) && position !== 'hidden' && playback.atLive &&
                  <div className={styles.score} data-score={position}>
                    <VenueScore info={score} loading={snapshot.isPending} />
                  </div>}
              </>;
            }}
            banner={watch && desktop && <AdBanner isFullscreen={screen.full} />}
            fullscreenControls={screen.full && chat && <button aria-label={showChat ? 'Скрыть чат' : 'Открыть чат'}
              aria-expanded={showChat} onClick={toggleChat}><ChatCircle /></button>}>
            <button aria-label="Расписание" aria-expanded={!!scheduled}
              onClick={() => setSchedule(scheduled ? undefined : active?.id)}>
              <CalendarDots size={20} />Расписание
            </button>
            {chat && <button aria-label={showChat ? 'Скрыть чат' : 'Открыть чат'}
              aria-expanded={showChat} onClick={toggleChat}><ChatCircle size={20} />Чат</button>}
          </MultiviewPlayer>
          {!mini && chat && <aside aria-label="Чат турнира" className={styles.chat} hidden={!showChat}>
            <div className={styles.chatHeader}>
              <ChatCircle size={20} />Чат турнира
              {viewers != null && <span className={styles.viewers} aria-label={`Зрителей в чате: ${viewers}`}>
                {viewers}
              </span>}
              <button aria-label="Закрыть чат" onClick={toggleChat}><X size={18} /></button>
            </div>
            <div className="min-h-0 flex-1">
              <Chat {...chat} eventId={event.id} onAccessChanged={refresh} onViewersChange={setViewers} />
            </div>
          </aside>}
          {menu.drawer}
        </div> : <div className={styles.ended}>
          {menu.sidebar}
          <p role="status">{event.isLive ? 'Ожидаем начало трансляции…' : 'Эфир завершён.'}</p>
          {menu.drawer}
        </div>}
        {!mini && venues.some(v => !v.hlsUrl) && <div className={styles.offline}>
          {venues.filter(v => !v.hlsUrl).map(v => {
            const score = info(v);
            return <section key={v.id} aria-label={venueName(v)} aria-current={scheduled === v || undefined}>
              <button aria-label={`Показать схватки · ${venueName(v)}`} aria-pressed={scheduled === v}
                onClick={() => setSchedule(v.id)}>{venueName(v)} · Без видео</button>
              <VenueScore info={score} loading={snapshot.isPending} />
              {score.id && <OfficialsClock timeline={timelines.get(v.id)} boutId={score.id} />}
            </section>;
          })}
        </div>}
        {!mini && scheduled && details && <section aria-label="Очередь схваток" className={styles.queue}>
          <select className="catalog-select" aria-label="Ковёр" value={scheduled.id}
            onChange={e => setSchedule(e.target.value)}>
            {venues.map(v => <option key={v.id} value={v.id}>{venueName(v)}</option>)}
          </select>
          {details.id && <Link prefetch={false} href={`${parent}?boutId=${encodeURIComponent(details.id)}`}>
            Карточка схватки
          </Link>}
          <Link prefetch={false} href={`${parent}?venueNumber=${scheduled.number}`}>Схватки этого ковра</Link>
          <Link prefetch={false} replace href={`${parent}?tab=schedule`}>Всё расписание</Link>
          <button aria-label="Закрыть расписание" onClick={() => setSchedule(undefined)}><X size={18} /></button>
          <ul>{details.waiting.length ? details.waiting.map(bout => <li key={bout.id}>
            <Link prefetch={false} href={`${parent}?boutId=${encodeURIComponent(bout.id)}`}>
              {bout.redLastName ?? 'Красный'} — {bout.blueLastName ?? 'Синий'}
            </Link>
          </li>) : <li>Следующих схваток пока нет.</li>}</ul>
        </section>}
        {!mini && lead && <BoutReplays key={event.id} eventId={event.id} venues={venues} from="multiview" />}
      </div>
    </div>
  );
}
