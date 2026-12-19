'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowSquareOut, CalendarBlank, MapPin, MapTrifold, Play, SquaresFour, Timer } from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BoutFeed } from '@/components/BoutFeed';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { CatalogError, CatalogLoading } from '@/components/catalog/CatalogStates';
import { EventStatus } from '@/components/catalog/CatalogStatus';
import { EventCover } from '@/components/catalog/EventCover';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath, flag, mapLink, videoLink } from '@/lib/catalog';
import { levels, tournamentDates } from '@/lib/tournament';
import { Bouts, Broadcasts, CurrentBouts, Participants } from './LocalTournament';
import { Protocol } from './Protocol';

type Detail = ApiSchemas['EventDetailDto'];
const labels = {
  overview: 'Обзор', broadcasts: 'Трансляции', schedule: 'Расписание', participants: 'Участники',
  matches: 'Схватки', brackets: 'Турнирные сетки', results: 'Результаты', medals: 'Медальный зачёт', recordings: 'Записи',
};
type Section = keyof typeof labels;

export function sections(event: Detail) {
  const info = event.catalog!;
  const categories = info.categories ?? [];
  const historic = info.source === 'historical';
  const remote = categories.length > 0;
  const local = info.source === 'local';
  return {
    overview: true,
    broadcasts: info.liveCount > 0,
    schedule: (local && info.boutCount > info.finishedCount) || !!info.scheduleUrl || remote && info.marker !== 'finished',
    participants: (local && info.boutCount > 0) || remote,
    matches: info.boutCount > 0 || remote,
    brackets: categories.some(item => item.bracket),
    results: info.finishedCount > 0 || !!info.resultsUrl || historic || remote && info.marker !== 'upcoming',
    medals: historic || remote && info.marker === 'finished',
    recordings: info.recordingCount > 0,
  };
}

function Documents({ event }: { event: Detail }) {
  const info = event.catalog!;
  const docs = [[info.scheduleUrl, 'Расписание'], [info.resultsUrl, 'Результаты'], [info.officialUrl, 'Официальная страница']];
  if (!docs.some(([url]) => url)) return null;
  return <section className="catalog-docs">
    <h3>Официальные материалы</h3>
    <div className="catalog-buttons">{docs.map(([url, name]) => url && <a className="catalog-link"
      key={name} href={url} target="_blank" rel="noopener noreferrer">{name}<ArrowSquareOut aria-hidden /></a>)}</div>
  </section>;
}

function Summary({ event }: { event: Detail }) {
  const info = event.catalog!;
  const path = eventPath(event.id);
  const map = mapLink(event);
  const video = videoLink(event);
  const place = [info.country, event.city, event.address].filter(Boolean).join(', ');
  return <>
    <div className="catalog-summary">
      <div>
        {video ? <Link className="catalog-media-link" prefetch={false} href={video} aria-label="Смотреть видео">
          <EventCover event={event} lead />
        </Link> : <EventCover event={event} lead />}
      </div>
      <section>
        <h2>О турнире</h2>
        <dl className="catalog-facts">
          <div><dt>Когда</dt><dd>{tournamentDates(event)}</dd></div>
          <div><dt>Где</dt><dd>{flag(info.countryCode)} {place || 'Место уточняется'}
            {map && <Link className="catalog-link" prefetch={false} href={map}><MapTrifold aria-hidden />На карте</Link>}</dd></div>
          {levels[event.level] && <div><dt>Уровень</dt><dd>{levels[event.level]}</dd></div>}
          {!!info.disciplines.length && <div><dt>Дисциплины</dt><dd>{info.disciplines.join(', ')}</dd></div>}
          {!!info.ageGroups.length && <div><dt>Возраст</dt><dd>{info.ageGroups.join(', ')}</dd></div>}
          {info.participantCount != null && <div><dt>Участники</dt><dd>{info.participantCount}</dd></div>}
          {info.venueCount > 0 && <div><dt>Ковры</dt><dd>{event.venues.map(v => v.name || `№ ${v.number}`).join(', ')}</dd></div>}
          {info.boutCount > 0 && <div><dt>Схватки</dt><dd>{info.boutCount}</dd></div>}
        </dl>
        <div className="catalog-buttons">
          {video && <Link className="catalog-action" prefetch={false} href={video}><Play weight="fill" aria-hidden />
            {info.liveCount ? 'Смотреть эфир' : 'Смотреть запись'}</Link>}
          {info.source === 'local' && info.boutCount > 0 && <Link className="catalog-outline" prefetch={false} href={`${path}?feed=1`}>Лента схваток</Link>}
        </div>
      </section>
    </div>
    <CurrentBouts event={event} />
    {!!info.categories?.length && <details className="catalog-categories">
      <summary>Весовые категории · {info.categories.length}</summary>
      <div className="catalog-tags">{info.categories.map(c =>
        <Link key={c.id} prefetch={false} className="catalog-outline"
          href={`${path}?tab=matches&category=${encodeURIComponent(c.id)}`}>{c.label}</Link>)}</div>
    </details>}
    <Documents event={event} />
    {event.partner && <a className="catalog-partner" target="_blank" rel="noopener noreferrer" href={event.partner.link}>
      <img alt="" src={event.partner.logoUrl} />{event.partner.text}<ArrowSquareOut aria-hidden />
    </a>}
  </>;
}

function Tournament({ eventId, initialTitle }: { eventId: string; initialTitle?: string }) {
  const params = useSearchParams();
  const detail = useQuery({
    queryKey: ['public-event', eventId, 'world'],
    queryFn: ({ signal }) => api.get<Detail>(`/v1/public${eventPath(eventId)}?catalog=world`, { signal }),
    refetchInterval: query => query.state.data?.isLive ? 10_000 : 60_000,
    retry: retryRateLimitedRead,
  });
  const back = <Link prefetch={false} className="catalog-link" href="/events"><ArrowLeft aria-hidden />Турниры</Link>;
  if (detail.isPending) return <>{back}{initialTitle && <h1 className="catalog-title">{initialTitle}</h1>}<CatalogLoading label="Загружаем турнир…" /></>;
  if (detail.error instanceof ApiRequestError && detail.error.status === 404) {
    return <>{back}<p className="catalog-empty" role="status">Турнир недоступен.</p></>;
  }
  const event = detail.data;
  if (!event?.catalog) return <>{back}<CatalogError retry={() => void detail.refetch()} /></>;
  const info = event.catalog;
  const local = info.source === 'local';
  const path = eventPath(event.id);
  const available = sections(event);
  const tabs = (Object.keys(labels) as Section[]).filter(key => available[key]);
  const section = tabs.find(key => key === params.get('tab')) ?? 'overview';
  const venue = Number(params.get('venueNumber'));
  const category = params.get('category');
  const protocols = !!info.categories?.length || info.source === 'historical';

  function changeTab(tab: Section) {
    const query = new URLSearchParams();
    if (tab !== 'overview') query.set('tab', tab);
    if (tab !== 'overview' && category) query.set('category', category);
    window.history.pushState(null, '', query.size ? `${path}?${query}` : path);
  }
  return <>
    <div className="catalog-breadcrumb">{back}<EventStatus info={info} /></div>
    <header className="catalog-heading">
      <div>
        <h1>{event.title}</h1>
        <div className="catalog-meta">
          <span><CalendarBlank aria-hidden />{tournamentDates(event)}</span>
          {event.city && <span><MapPin aria-hidden />{event.city}</span>}
          {!!event.sport && <span>{event.sport}</span>}
        </div>
      </div>
      {local && <div className="catalog-buttons">
        {info.venueCount > 0 && <Link prefetch={false} className="catalog-outline" href={path + '?feed=score'}>
          Только счёт
        </Link>}
        {info.venueCount > 1 && event.isLive && <Link prefetch={false} className="catalog-action" href={path + '/multiview'}>
          <SquaresFour aria-hidden />Мультивью
        </Link>}
        {info.venueCount > 0 && <Link prefetch={false} className="catalog-outline" href={path + '/scoreboard'}>
          <Timer aria-hidden />Табло
        </Link>}
        <TournamentSubscription compact eventId={event.id} subscribed={event.subscribed} />
      </div>}
    </header>
    <nav className="catalog-tabs" aria-label="Разделы турнира">
      {tabs.map(key => <button key={key} type="button" aria-current={section === key ? 'page' : undefined}
        onClick={() => changeTab(key)}>
        {labels[key]}
        {key === 'broadcasts' && <span>{info.liveCount}</span>}
        {key === 'recordings' && <span>{info.recordingCount}</span>}
      </button>)}
    </nav>
    {(info.unavailable || detail.isRefetchError) && <p className="catalog-notice" role="status">Часть данных турнира временно недоступна.</p>}
    <div className="catalog-tab-content" key={section}>
      {section === 'overview' && <Summary event={event} />}
      {section === 'broadcasts' && <Broadcasts event={event} initial={venue} />}
      {section === 'participants' && local && <Participants eventId={event.id} />}
      {local && info.boutCount > 0 && (section === 'matches' || section === 'results' || section === 'recordings' || section === 'schedule')
        && <Bouts event={event} section={section} />}
      {protocols && section !== 'overview' && section !== 'recordings' && section !== 'broadcasts'
        && <Protocol event={event} section={section} initial={category} />}
      {section === 'schedule' && info.scheduleUrl && <a className="catalog-link" target="_blank" rel="noopener noreferrer"
        href={info.scheduleUrl}>Официальное расписание<ArrowSquareOut aria-hidden /></a>}
      {section === 'results' && info.resultsUrl && <a className="catalog-link" target="_blank" rel="noopener noreferrer"
        href={info.resultsUrl}>Протокол результатов<ArrowSquareOut aria-hidden /></a>}
    </div>
  </>;
}

export function TournamentPage({ eventId, phone, initialTitle, incomingQuery }: {
  eventId: string; phone: boolean; initialTitle?: string; incomingQuery: string;
}) {
  const desktop = useCatalogDesktop(phone);
  if (!desktop && !eventId.includes(':')) return <BoutFeed eventId={eventId} initialTitle={initialTitle} incomingQuery={incomingQuery} />;
  return <main className={`liga-catalog catalog-scroll${desktop ? '' : ' catalog-mobile'}`}>
    <div className="catalog-main"><Tournament eventId={eventId} initialTitle={initialTitle} /></div>
  </main>;
}
