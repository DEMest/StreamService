'use client';

import { useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import { CornersIn, CornersOut, Play, SpeakerHigh, SpeakerSlash, SquaresFour } from '@phosphor-icons/react';
import { BoutResult, boutLastNames, boutScoreText } from '@/components/BoutResult';
import { BoutLike } from '@/components/BoutLike';
import { VenueVideo } from '@/components/VenueVideo';
import { AthleteCards } from '@/components/catalog/AthleteCards';
import { CatalogError, CatalogLoading, MoreResults } from '@/components/catalog/CatalogStates';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { useBoutCards } from '@/hooks/useBoutCards';
import { latestTiming } from '@/lib/timing';
import type { MatPlayerHandle } from '@/components/MatPlayer';
import { TimingOverlay } from '@/components/TimingOverlay';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { venueBout } from '@/lib/venue-bout';
import { venueViewMode } from '@/lib/bout-media';
import { eventPath, uniqueItems } from '@/lib/catalog';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';

type Detail = ApiSchemas['EventDetailDto'];
type Bout = ApiSchemas['BoutCardDto'];
type Score = ApiSchemas['BoutScoreDto'] | ApiSchemas['PublicScoreboardBoutDto'];

export function Participants({ eventId }: { eventId: string }) {
  return <section><h2>Состав турнира</h2><AthleteCards filters={{ eventId }} /></section>;
}

function Scoreline({ bout }: { bout: Score }) {
  const { red, blue } = boutLastNames(bout);
  return <div className="catalog-score">
    <div><small>Красный угол</small><span>{red || 'Уточняется'}</span></div>
    <div><b>{bout.status === 'waiting' ? '—' : boutScoreText(bout)}</b><BoutResult bout={bout} /></div>
    <div><small>Синий угол</small><span>{blue || 'Уточняется'}</span></div>
  </div>;
}

export function CurrentBouts({ event }: { event: Detail }) {
  const { bouts } = usePublicScoreboard(event.id, event.catalog?.source === 'local');
  const current = event.venues.flatMap(venue => {
    const live = venueBout(venue, Array.from(bouts.values()).filter(b => b.venueId === venue.id));
    return live?.status === 'live' ? [{ venue, live }] : [];
  });
  if (!current.length) return null;
  return <section>
    <h2>Сейчас на коврах</h2>
    <div className="catalog-grid">{current.map(({ venue, live }) => <Link key={venue.id}
      href={`${eventPath(event.id)}?boutId=${encodeURIComponent(live.id)}`} prefetch={false}
      className="catalog-current-bout">
      <span>{venue.name || `Ковёр ${venue.number}`}</span>
      <Scoreline bout={live} />
    </Link>)}</div>
  </section>;
}

function scheduled(bout: Bout, zone: string | null) {
  if (!bout.scheduledAt) return;
  const options = { dateStyle: 'short', timeStyle: 'short' } as const;
  const time = new Date(bout.scheduledAt);
  try { return time.toLocaleString('ru-RU', { ...options, timeZone: zone || 'UTC' }); }
  catch { return time.toLocaleString('ru-RU', { ...options, timeZone: 'UTC' }); }
}

export function Bouts({ event, section, initialMat }: {
  initialMat?: number;
  event: Detail; section: 'matches' | 'schedule' | 'recordings' | 'results';
}) {
  const [mat, setMat] = useState(initialMat ? String(initialMat) : '');
  const [weight, setWeight] = useState('');
  const path = eventPath(event.id);
  const options = useQuery({
    queryKey: ['bout-filters', event.id],
    queryFn: ({ signal }) => api.get<ApiSchemas['BoutFilterOptionsDto']>(`/v1/public${path}/bout-filters`, { signal }),
    staleTime: 60_000, retry: retryRateLimitedRead,
  });
  const data = useInfiniteQuery({
    queryKey: ['public-bouts', event.id, 'catalog', section, mat, weight],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams();
      if (pageParam) query.set('cursor', pageParam);
      if (mat) query.set('venueNumber', mat);
      if (weight) query.set('weightClass', weight);
      query.set('section', section);
      return api.get<ApiSchemas['BoutFeedPageDto']>(`/v1/public${path}/bouts?${query}`, { signal });
    },
    initialPageParam: null as string | null, getNextPageParam: page => page.nextCursor,
    refetchInterval: event.isLive ? 15_000 : false, retry: retryRateLimitedRead,
  });
  const bouts = useBoutCards(event.id, uniqueItems(data.data?.pages), mat, undefined, false);
  const changed = data.error instanceof ApiRequestError && data.error.code === 'BOUT_FEED_CHANGED';
  return <section>
    <div className="catalog-list-header">
      <h2>{section === 'schedule' ? 'Ближайшие схватки' : section === 'recordings' ? 'Записи схваток'
        : section === 'results' ? 'Завершённые схватки' : 'Все схватки'}</h2>
      <div className="catalog-buttons">
        <select className="catalog-select" aria-label="Ковёр" value={mat} onChange={e => setMat(e.target.value)}>
          <option value="">Все ковры</option>
          {event.venues.map(v => <option key={v.id} value={v.number}>{v.name || `Ковёр ${v.number}`}</option>)}
        </select>
        {!!options.data?.weightClasses.length && <select className="catalog-select" aria-label="Вес" value={weight} onChange={e => setWeight(e.target.value)}>
          <option value="">Все веса</option>
          {options.data.weightClasses.map(w => <option value={w} key={w}>{w}</option>)}
        </select>}
        <Link prefetch={false} className="catalog-link" href={`${path}?feed=1`}>Лента схваток</Link>
      </div>
    </div>
    {section === 'schedule' && <p className="catalog-coverage">Время по месту проведения · {event.timeZone || 'UTC'}</p>}
    {data.isPending ? <CatalogLoading compact label="Загружаем схватки…" /> : data.isError && !bouts.length
      ? <CatalogError retry={() => void data.refetch()} /> : !bouts.length && <p role="status" className="catalog-note">Схваток пока нет.</p>}
    {!!bouts.length && <div className="catalog-bout-list">
      {bouts.map(bout => <div key={bout.id} className="catalog-bout-row">
        <Link prefetch={false} href={`${path}?boutId=${encodeURIComponent(bout.id)}`}>
          <div>
            <strong>Ковёр {bout.venueNumber}{bout.sequence != null && ` · № ${bout.sequence}`}</strong>
            <small>{[bout.weightClass, scheduled(bout, event.timeZone)].filter(Boolean).join(' · ')}</small>
          </div>
          <Scoreline bout={bout} />
          <span className="catalog-link">{bout.recording || bout.status === 'live' && bout.hlsUrl
            ? <><Play weight="fill" aria-hidden />{bout.recording?.partial ? 'Запись до обрыва' : bout.recording ? 'Запись' : 'В эфире'}</>
            : BOUT_STATUS_LABELS[bout.status]}</span>
        </Link>
        <BoutLike eventId={event.id} bout={bout} active />
      </div>)}
    </div>}
    {changed ? <button className="catalog-link" onClick={() => void data.refetch()}>Расписание изменилось. Обновить список</button>
      : data.hasNextPage && <MoreResults pending={data.isFetchingNextPage} failed={data.isFetchNextPageError}
        next={() => void data.fetchNextPage()} />}
  </section>;
}

export function Broadcasts({ event, initial }: { event: Detail; initial: number }) {
  const { bouts, timelines } = usePublicScoreboard(event.id);
  const player = useRef<MatPlayerHandle>(null);
  const venues = event.venues.filter(v => v.hlsUrl);
  const [selected, setSelected] = useState(initial);
  const [sound, setSound] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const screen = usePlayerScreen();
  const venue = venues.find(v => v.number === selected) ?? venues[0];
  if (!venue?.hlsUrl) return <p role="status">Эфир завершён.</p>;
  const timeline = timelines?.get(venue.id);
  const bout = venueBout(venue, Array.from(bouts.values()).filter(b => b.venueId
    ? b.venueId === venue.id : b.venueNumber === venue.number));
  return <div className="catalog-tv">
    <div>
      <div className="catalog-player" ref={screen.frame} data-player-full={screen.full || undefined}>
        <VenueVideo key={venue.id} playerRef={player} src={venue.hlsUrl} viewMode={venueViewMode(venue.quad)} active
          pending={<p role="status">Загружаем эфир…</p>} fallback={<p role="status">Ждём видео с ковра…</p>}
          volume={sound ? 1 : 0} onMutedFallback={() => setSound(false)} />
        {timeline && <TimingOverlay key={`timing-${venue.id}`} timeline={timeline} player={player} venueName={venue.name} />}
        <button type="button" className="venue-screen lg:hidden" onClick={screen.toggle}
          aria-label={screen.full ? 'Выйти из полноэкранного режима' : 'На весь экран'}>
          {screen.full ? <CornersIn aria-hidden /> : <CornersOut aria-hidden />}
        </button>
        <button type="button" aria-pressed={sound} onClick={() => setSound(!sound)}
          aria-label={sound ? 'Выключить звук' : 'Включить звук'}>
          {sound ? <SpeakerHigh aria-hidden /> : <SpeakerSlash aria-hidden />}
        </button>
      </div>
      {bout && !latestTiming(timeline) && <Link className="catalog-current-bout" href={`${eventPath(event.id)}?boutId=${encodeURIComponent(bout.id)}`}
        prefetch={false}><Scoreline bout={bout} /></Link>}
    </div>
    <aside>
      <h2>В эфире</h2>
      <Link className="catalog-link" prefetch={false} href={`${eventPath(event.id)}?feed=score`}>Только счёт</Link>
      {venues.map(v => <button key={v.id} type="button" aria-pressed={v.id === venue.id}
        onClick={() => setSelected(v.number)}><Play weight="fill" aria-hidden />{v.name || `Ковёр ${v.number}`}</button>)}
      <Link className="catalog-link" prefetch={false} href={`${eventPath(event.id)}/multiview`}>
        <SquaresFour aria-hidden />Открыть плеер с чатом
      </Link>
    </aside>
    {!!event.catalog?.boutCount && <div className="venue-schedule lg:hidden">
      <button type="button" className="catalog-outline" aria-expanded={schedule} onClick={() => setSchedule(!schedule)}>
        {schedule ? 'Скрыть расписание' : 'Расписание ковра'}
      </button>
      {schedule && <Bouts key={venue.id} event={event} section="schedule" initialMat={venue.number} />}
    </div>}
  </div>;
}
