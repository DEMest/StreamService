'use client';

import Link from 'next/link';
import { ArrowRight, CalendarBlank, ListNumbers, MapPin, Play, SquaresFour } from '@phosphor-icons/react';
import { useSearchParams } from 'next/navigation';
import { useCatalogReturn } from '@/components/catalog/CatalogReturn';
import { CatalogFilters } from '@/components/catalog/CatalogFilters';
import { CatalogEmpty, CatalogError, CatalogLoading, MoreResults } from '@/components/catalog/CatalogStates';
import { Coverage } from '@/components/catalog/CatalogStatus';
import { EventCover } from '@/components/catalog/EventCover';
import { useCatalog } from '@/components/catalog/useCatalog';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { Bookmark } from '@/components/afisha/saved';
import { ArchiveTournaments } from '@/components/afisha/ArchiveTournaments';
import { eventPath, pageCoverage, shortDates, videoLink, type CatalogEvent, type EventQuery } from '@/lib/catalog';
import { levels } from '@/lib/tournament';
import { eventCards, useEventPages, type EventPage } from './useEventPages';

function leadTarget(event: CatalogEvent) {
  const video = videoLink(event);
  const info = event.catalog;
  if (video) return { href: video, Icon: Play, label: info?.liveCount ? 'Смотреть эфир' : 'Смотреть запись' };
  const path = eventPath(event.id);
  if (info?.marker === 'finished' && (info.finishedCount || info.source === 'historical' || info.source === 'uww' || info.externalRef)) {
    return { href: `${path}?tab=results`, Icon: ListNumbers, label: 'Результаты' };
  }
  return { href: path, Icon: CalendarBlank, label: 'О турнире' };
}

export function Headliner({ event }: { event: CatalogEvent }) {
  const { href, Icon, label } = leadTarget(event);
  const path = eventPath(event.id);
  const info = event.catalog;
  const place = [event.city, info?.countryCode !== 'RU' && info?.country].filter(Boolean).join(', ');
  const level = levels[event.level];
  const discipline = info?.disciplines[0] ?? event.sport;
  return <article className="catalog-lead">
    <div>
      <p className="catalog-kicker">
        {info?.liveCount && level ? `${level} турнир` : discipline || level || 'Турнир'}
      </p>
      <h1 className="catalog-title" data-long={event.title.length > 54}>
        <Link href={path} prefetch={false}>{event.title.replace(/(^|\s)(по|на|от|в|к|с|из|и)\s+/gi, '$1$2\u00a0')}</Link>
      </h1>
      <div className="catalog-meta">
        <span><CalendarBlank aria-hidden />{shortDates(event)}</span>
        {place && <span><MapPin aria-hidden />{place}</span>}
      </div>
      <div className="catalog-buttons">
        <Link className="catalog-action" prefetch={false} href={href}>
          <Icon aria-hidden weight={Icon === Play ? 'fill' : 'bold'} />{label}
        </Link>
        <div className="af"><Bookmark id={`e-${event.id}`} /></div>
        {!!info?.liveCount && info.venueCount > 1 ?
          <Link className="catalog-outline" prefetch={false} href={`${path}/multiview`}>
            <SquaresFour aria-hidden />Мультивью
          </Link> : info?.source === 'local' && <TournamentSubscription eventId={event.id} subscribed={event.subscribed} compact />}
      </div>
    </div>
    <Link className="catalog-media-link" prefetch={false} href={href} aria-label={`${label} · ${event.title}`}>
      <EventCover event={event} lead />
    </Link>
  </article>;
}

export function PosterGrid({ items }: { items: CatalogEvent[] }) {
  return <div className="catalog-grid">
    {items.map(event => <article key={event.id} className="catalog-poster">
      <Link prefetch={false} href={leadTarget(event).href}
        aria-label={`${leadTarget(event).label} · ${event.title}`}>
        <EventCover event={event} />
      </Link>
      <Link prefetch={false} href={eventPath(event.id)}>
        <strong>{event.title}</strong>
        <span>{[event.city || event.catalog?.country, event.catalog?.disciplines.join(', ') || event.sport].filter(Boolean).join(' · ')}</span>
      </Link>
      <div className="af af-live-save"><Bookmark id={`e-${event.id}`} /></div>
    </article>)}
  </div>;
}

function Notice({ event }: { event: CatalogEvent }) {
  const c = event.catalog;
  if (!c || c.liveCount) return null;
  const text = c.marker === 'finished'
    ? 'Эфиров и анонсов пока нет. ' + (c.recordingCount ? 'Можно посмотреть записи прошедших турниров.' : 'Можно открыть прошедшие турниры.')
    : c.calendarNow || c.marker === 'live' || event.datesPending ? 'Сейчас прямых эфиров нет.'
    : `Сейчас эфиров нет. Ближайший турнир начнётся ${shortDates({ ...event, endsOn: event.startsOn })}.`;
  return <p className="catalog-note" role="status">{text}</p>;
}

export function EventsCatalog({ initial, fetchedAt }: { initial?: EventPage; fetchedAt: number }) {
  const controls = useCatalog('events');
  const { params } = controls;
  const key = params.toString();
  const expanded = useSearchParams().get('all') === '1' || !!key;
  const query: EventQuery = { ...Object.fromEntries(params), catalog: 'world', limit: 16 };
  const list = useEventPages(query, true, fetchedAt, !key ? initial : undefined);
  const position = useCatalogReturn('/events', !list.isPending);
  const [hero, ...others] = eventCards(list.data);
  const coverage = pageCoverage(list.data?.pages);
  const more = list.hasNextPage || others.length > 3;
  const source = params.get('source');
  const disabled = !!source && !!coverage && !coverage.enabled.some(value => value === source);
  const showNext = () => void list.fetchNextPage();
  const archive = hero?.catalog?.marker === 'finished' && !key;
  return <main className="liga-catalog catalog-scroll">
    <div className="catalog-main" {...position}>
      <div className={hero ? 'af-catalog-head af-compact-head' : 'af-catalog-head'}>
        {hero ? <p>Турниры</p> : <h1>Турниры</h1>}
        <Link prefetch={false} href="/events?feed=1" className="catalog-link"><SquaresFour aria-hidden />Афиши</Link>
      </div>
      <CatalogFilters controls={controls} hasBroadcast={!!hero?.catalog?.liveCount || others.some(e => !!e.catalog?.liveCount)} />
      {list.isPending ? <CatalogLoading /> : !hero && list.isError ?
        <CatalogError retry={() => void list.refetch()} reset={key ? controls.reset : undefined} /> :
        !hero && !list.hasNextPage && !key && !coverage?.unavailable.length ? <ArchiveTournaments reset={controls.reset} /> :
        !hero && !list.hasNextPage ? <CatalogEmpty kind="events" filtered={!!key} reset={controls.reset}
          disabled={disabled} subscriptions={params.has('subscriptions')} /> : <>
          {hero && !key && <Notice event={hero} />}
          {hero && <Headliner event={hero} />}
          {!hero && list.hasNextPage && <p role="status" className="catalog-note">
            В этой части списка совпадений нет. Продолжите поиск.
          </p>}
          {hero && (others.length > 0 || more && !expanded) && <>
            <div className="catalog-section">
              <h2>{archive ? 'Прошедшие турниры' : 'Другие турниры'}</h2>
              {!expanded && more && <button className="catalog-link" type="button" onClick={() => {
                window.history.replaceState(null, '', '/events?all=1');
                if (others.length <= 3 && list.hasNextPage) showNext();
              }}>Все турниры<ArrowRight aria-hidden weight="bold" /></button>}
            </div>
            <PosterGrid items={expanded ? others : others.slice(0, 3)} />
          </>}
          {(expanded || !hero) && list.hasNextPage && <MoreResults pending={list.isFetchingNextPage} failed={list.isFetchNextPageError} next={showNext} />}
          {list.isRefetchError && <p className="catalog-notice" role="status">Не удалось обновить список турниров.</p>}
        </>}
      <Coverage data={coverage} calendar />
    </div>
  </main>;
}
