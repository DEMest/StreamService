'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Play } from '@phosphor-icons/react';
import { BoutResult, boutLastNames, boutScoreText } from '@/components/BoutResult';
import { ReplayGrid } from '@/components/BoutReplays';
import { BoutLike } from '@/components/BoutLike';
import { AthleteCards } from '@/components/catalog/AthleteCards';
import { CatalogError, CatalogLoading, MoreResults } from '@/components/catalog/CatalogStates';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { useBoutCards, useBoutSection, type BoutSection } from '@/hooks/useBoutCards';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { venueBout } from '@/lib/venue-bout';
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

export function Bouts({ event, section }: { event: Detail; section: BoutSection }) {
  const recordings = section === 'recordings';
  const [mat, setMat] = useState('');
  const [weight, setWeight] = useState('');
  const path = eventPath(event.id);
  const options = useQuery({
    queryKey: ['bout-filters', event.id],
    queryFn: ({ signal }) => api.get<ApiSchemas['BoutFilterOptionsDto']>(`/v1/public${path}/bout-filters`, { signal }),
    staleTime: 60_000, retry: retryRateLimitedRead,
  });
  const data = useBoutSection(event.id, section, { mat, weight, live: event.isLive });
  const bouts = useBoutCards(event.id, uniqueItems(data.data?.pages), mat, undefined, false);
  const changed = data.error instanceof ApiRequestError && data.error.code === 'BOUT_FEED_CHANGED';
  return <section>
    <div className="catalog-list-header">
      <h2>{section === 'schedule' ? 'Ближайшие схватки' : section === 'recordings' ? 'Записи схваток'
        : section === 'results' ? 'Завершённые схватки' : 'Все схватки'}</h2>
      <div className="catalog-buttons">
        {!recordings && <select className="catalog-select" aria-label="Ковёр" value={mat}
          onChange={e => setMat(e.target.value)}>
          <option value="">Все ковры</option>
          {event.venues.map(v => <option key={v.id} value={v.number}>{v.name || `Ковёр ${v.number}`}</option>)}
        </select>}
        {!!options.data?.weightClasses.length && <select className="catalog-select" aria-label="Вес" value={weight} onChange={e => setWeight(e.target.value)}>
          <option value="">Все веса</option>
          {options.data.weightClasses.map(w => <option value={w} key={w}>{w}</option>)}
        </select>}
        <Link prefetch={false} className="catalog-link" href={`${path}?feed=1`}>Лента схваток</Link>
      </div>
    </div>
    {section === 'schedule' && <p className="catalog-coverage">Время по месту проведения · {event.timeZone || 'UTC'}</p>}
    {data.isPending ? <CatalogLoading compact label="Загружаем схватки…" /> : data.isError && !bouts.length
      ? <CatalogError retry={() => void data.refetch()} />
      : !recordings && !bouts.length && <p role="status" className="catalog-note">Схваток пока нет.</p>}
    {recordings && (data.isSuccess || !!bouts.length) && (
      <ReplayGrid eventId={event.id} venues={event.venues} from="recordings" bouts={bouts} />
    )}
    {!!bouts.length && !recordings && <div className="catalog-bout-list">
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

export { TournamentPlayer as Broadcasts } from '@/components/TournamentMultiview';
