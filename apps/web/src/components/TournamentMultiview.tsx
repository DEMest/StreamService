'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CalendarDots, CaretLeft, ChatCircle, SpeakerHigh, SpeakerSlash, SquaresFour, X } from '@phosphor-icons/react';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { useTournamentPlayback } from '@/hooks/useTournamentPlayback';
import { ApiRequestError, api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { ordered } from '@/lib/viewer-layout';
import { venueBout } from '@/lib/venue-bout';
import { liveChat, venueViewMode } from '@/lib/bout-media';
import { latestTiming } from '@/lib/timing';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';
import { BoutReplays } from './BoutReplays';
import { Chat } from './Chat';
import { AdBanner } from './AdBanner';
import { useCatalogDesktop } from './catalog/useCatalog';
import { PlayerControls } from './PlayerControls';
import { VenueVideo } from './VenueVideo';
import { OfficialsClock, TimingOverlay } from './TimingOverlay';
import { TimingFrame, TimingRegion } from './WatchTiming';
import styles from './TournamentMultiview.module.css';

type Detail = ApiSchemas['EventDetailDto'];
type Venue = ApiSchemas['EventVenueDto'];
type Bout = ApiSchemas['PublicScoreboardBoutDto'];
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
const channel = (venue: Venue) => JSON.stringify([venue.id, venue.hlsUrl, venue.quad]);
const venueName = (venue: Venue) => venue.name || `Ковёр ${venue.number}`;
function shortName(venue: Venue) {
  const label = venueName(venue).replace(/^ков[её]р\s+/i, '');
  return label.length <= 2 ? label : venue.number;
}

function videoSources(venues: Venue[]) {
  // Четверти одного кадра используют один декодер, одну шкалу и один звук.
  const sources = new Map<string, Venue[]>();
  for (const venue of venues) {
    if (!venue.hlsUrl) continue;
    const group = sources.get(venue.hlsUrl) ?? [];
    group.push(venue);
    sources.set(venue.hlsUrl, group);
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
  const cameras = venues.filter(v => v.hlsUrl);
  const [camera, setCamera] = useState(() => cameras.find(v => v.number === initial)?.id);
  const [audioUrl, setAudioUrl] = useState<string>();
  const [lastChannel, setLastChannel] = useState<string>();
  const [replay, setReplay] = useState<string>();
  const [chatOpen, setChatOpen] = useState<boolean>();
  const [viewers, setViewers] = useState<number>();
  const [fullChat, setFullChat] = useState(false);
  const [atBottom, setAtBottom] = useState(false);
  const focus = cameras.find(v => v.id === camera);
  const active = focus ?? cameras.find(v => v.hlsUrl === audioUrl) ?? cameras[0];
  const activeChannel = active && channel(active);
  const sources = videoSources(focus ? [focus] : mini && active ? [active] : cameras);
  const urls = Array.from(sources.keys());
  const lead = active?.hlsUrl ?? undefined;
  const screen = usePlayerScreen(!desktop && !mini && !replay && !!lead);
  const { playback, controlsFor } = useTournamentPlayback(urls, lead, screen.full, !desktop,
    replay ? () => setReplay(undefined) : undefined);
  const lostAudio = !!audioUrl && !cameras.some(v => v.hlsUrl === audioUrl);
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
    if (!mini) setLastChannel(activeChannel);
    if (mini && ended) onClose?.();
  }, [mini, ended, onClose, activeChannel]);
  useEffect(() => {
    if (lostAudio || mini === 'bouts') playback.setVolume(0);
    if (lostAudio || (!audioUrl && lead)) setAudioUrl(lead);
  }, [lostAudio, mini, lead, audioUrl]);
  useEffect(() => {
    if (!screen.full) setFullChat(false);
  }, [screen.full]);

  if (mini && ended) return null;
  if (missing) return <p role="status">Турнир недоступен.</p>;
  if (!venues.length) return <p role="status">У турнира пока нет ковров.</p>;

  function select(id?: string) {
    const next = cameras.find(v => v.id === id);
    setReplay(undefined);
    setCamera(next?.id);
    if (next?.hlsUrl) setAudioUrl(next.hlsUrl);
    if (scheduled && next) setSchedule(next.id);
    playback.show();
  }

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
      <div className={styles.content}>
        {standalone && !mini && <nav aria-label="Разделы турнира" className={styles.toolbar}>
          <Link prefetch={false} href={parent} aria-label="К турниру"><CaretLeft size={20} /></Link>
          <h1>{event.title}</h1>
          <Link prefetch={false} href={`${parent}?feed=1`}>Схватки</Link>
          <Link prefetch={false} href={`${parent}/scoreboard`}>Табло</Link>
          <Link prefetch={false} href={`${parent}?feed=score`}>Только счёт</Link>
        </nav>}
        {!mini && (snapshot.isError || error) && <p role="status">Восстанавливаем связь с турниром…</p>}
        {mini && active && <div className={styles.bar}>
          <button aria-label={atBottom ? 'Перенести мини-плеер вверх' : 'Перенести мини-плеер вниз'}
            onClick={() => setAtBottom(!atBottom)}>{venueName(active)} {atBottom ? '↑' : '↓'}</button>
          {mini !== 'bouts' && <button aria-label={playback.volume ? 'Выключить звук' : 'Включить звук'}
            onClick={playback.toggleMute}>{playback.volume ? <SpeakerHigh /> : <SpeakerSlash />}</button>}
          <button aria-label="Закрыть мини-плеер" onClick={onClose}><X /></button>
        </div>}
        {lead ? <div ref={screen.frame} className={styles.frame} data-player-full={screen.full || undefined}
          data-chat={showChat || undefined}>
          <div className={styles.stage} onMouseMove={playback.onMouseMove}>
            <div className={styles.grid} data-count={urls.length}
              data-preset={urls.length > 1 ? layout?.preset : undefined}>
              {urls.map(url => {
                const group = sources.get(url)!;
                const first = group[0];
                const split = group.length > 1;
                const name = split ? group.map(venueName).join(', ') : venueName(first);
                const sound = url === lead && mini !== 'bouts' && !lostAudio ? playback.volume : 0;
                const binding = controlsFor(url);
                return <section key={url} aria-label={name} className={styles.video}>
                  <VenueVideo {...binding} src={url} viewMode={split ? 'multicam' : venueViewMode(first.quad)}
                    active volume={sound} onMutedFallback={() => { if (sound) playback.setVolume(0); }}
                    fallback={<p className={styles.waiting}>Ожидаем видео с ковра…</p>} />
                  {mini ? <Link prefetch={false} href={`${parent}/multiview`} className={styles.back}>
                    Вернуться в эфир
                  </Link> : <button className="absolute inset-0 w-full"
                    aria-label={desktop && urls.length > 1 ? `Развернуть · ${name}` : `Управление · ${name}`}
                    onClick={() => {
                      if (!desktop) playback.tap();
                      else if (urls.length > 1) select(first.id);
                      else playback.togglePause();
                    }} />}
                  <TimingFrame player={binding.playerRef} split={split}>
                    {group.map(venue => {
                      const timeline = timelines.get(venue.id);
                      const position = layout?.tiles.find(tile => tile.id === venue.id)?.score;
                      const score = info(venue);
                      return <TimingRegion key={venue.id} quad={split ? venue.quad : undefined}>
                        {timeline && <TimingOverlay timeline={timeline} player={binding.playerRef}
                          venueName={venueName(venue)} bottom={position === 'overlayBottom'} />}
                        {!mini && score.bout && !latestTiming(timeline) && position !== 'hidden' && playback.atLive &&
                          <div className={styles.score} data-score={position}>
                            <VenueScore info={score} loading={snapshot.isPending} />
                          </div>}
                      </TimingRegion>;
                    })}
                  </TimingFrame>
                  {urls.length > 1 && <button className={styles.audio} aria-pressed={!!sound}
                    aria-label={`${sound ? 'Выключить' : 'Включить'} звук · ${name}`}
                    onClick={() => {
                      setAudioUrl(url);
                      playback.setVolume(sound ? 0 : playback.volume || 1);
                      playback.show();
                    }}>
                    {sound ? <SpeakerHigh weight="fill" /> : <SpeakerSlash />}
                    <span>{name}</span>
                  </button>}
                </section>;
              })}
            </div>
            {watch && desktop && <AdBanner isFullscreen={screen.full} />}
            {!mini && <PlayerControls playback={playback} live toggleScreen={screen.toggle}>
              {screen.full && cameras.length > 1 && <label className="player-setting">
                <SquaresFour />
                <select aria-label="Выбор камеры" value={focus?.id ?? ''} onChange={e => select(e.target.value)}>
                  <option value="">Все ковры</option>
                  {cameras.map(v => <option key={v.id} value={v.id}>{venueName(v)}</option>)}
                </select>
              </label>}
              {screen.full && chat && <button aria-label={showChat ? 'Скрыть чат' : 'Открыть чат'}
                aria-expanded={showChat} onClick={toggleChat}><ChatCircle /></button>}
            </PlayerControls>}
          </div>
          {!mini && <div className={styles.switcher}>
            <div role="group" aria-label="Камеры" className={styles.cameras}>
              {cameras.length > 1 && <>
                <button aria-label="Все ковры" aria-pressed={!focus} onClick={() => select()}>
                  <SquaresFour weight="fill" />{desktop && 'Все ковры'}
                </button>
                {cameras.map(v => <button key={v.id} aria-label={`Камера · ${venueName(v)}`}
                  title={venueName(v)} aria-pressed={focus === v} onClick={() => select(v.id)}>
                  {desktop ? venueName(v) : shortName(v)}
                </button>)}
              </>}
            </div>
            <button aria-label="Расписание" aria-expanded={!!scheduled}
              onClick={() => setSchedule(scheduled ? undefined : active?.id)}>
              <CalendarDots size={20} />{desktop && 'Расписание'}
            </button>
            {chat && <button aria-label={showChat ? 'Скрыть чат' : 'Открыть чат'}
              aria-expanded={showChat} onClick={toggleChat}><ChatCircle size={20} />{desktop && 'Чат'}</button>}
          </div>}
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
        </div> : <p role="status">{event.isLive ? 'Ожидаем начало трансляции…' : 'Эфир завершён.'}</p>}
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
          <Link prefetch={false} href={`${parent}?tab=schedule`}>Всё расписание</Link>
          <button aria-label="Закрыть расписание" onClick={() => setSchedule(undefined)}><X size={18} /></button>
          <ul>{details.waiting.length ? details.waiting.map(bout => <li key={bout.id}>
            <Link prefetch={false} href={`${parent}?boutId=${encodeURIComponent(bout.id)}`}>
              {bout.redLastName ?? 'Красный'} — {bout.blueLastName ?? 'Синий'}
            </Link>
          </li>) : <li>Следующих схваток пока нет.</li>}</ul>
        </section>}
        {!mini && lead && <BoutReplays key={event.id} eventId={event.id} venues={venues} live={screen.frame}
          selectedId={replay} onSelect={setReplay} />}
      </div>
    </div>
  );
}
