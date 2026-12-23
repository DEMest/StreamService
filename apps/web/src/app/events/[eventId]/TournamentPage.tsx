'use client';

import { useQuery } from '@tanstack/react-query';
import { CatalogBack } from '@/components/catalog/CatalogReturn';
import { ArrowSquareOut, CalendarBlank, MapPin, MapTrifold, Play } from '@phosphor-icons/react';
import Link from 'next/link';
import { revealItem } from '@/components/catalog/revealItem';
import { useSearchParams } from 'next/navigation';
import { labels, sectionHref, sections } from '@/lib/tournament-sections';
import { CatalogError, CatalogLoading } from '@/components/catalog/CatalogStates';
import { EventStatus } from '@/components/catalog/CatalogStatus';
import { EventCover } from '@/components/catalog/EventCover';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath, flag, mapLink, videoLink } from '@/lib/catalog';
import { levels, tournamentDates } from '@/lib/tournament';
import { Bouts, CurrentBouts, Participants } from './LocalTournament';
import { Protocol } from './Protocol';

type Detail = ApiSchemas['EventDetailDto'];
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
        {video ? <Link className="catalog-media-link" replace={!!info.liveCount} prefetch={false} href={video} aria-label="Смотреть видео">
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
          {video && <Link className="catalog-action" replace={!!info.liveCount} prefetch={false} href={video}><Play weight="fill" aria-hidden />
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
  const back = <CatalogBack list="/events" />;
  if (detail.isPending) return <>{back}{initialTitle && <h1 className="catalog-title">{initialTitle}</h1>}<CatalogLoading label="Загружаем турнир…" /></>;
  if (detail.error instanceof ApiRequestError && detail.error.status === 404) {
    return <>{back}<p className="catalog-empty" role="status">Турнир недоступен.</p></>;
  }
  const event = detail.data;
  if (!event?.catalog) return <>{back}<CatalogError retry={() => void detail.refetch()} /></>;
  const info = event.catalog;
  const local = info.source === 'local';
  const tabs = sections(info);
  const section = tabs.find(key => key !== 'broadcasts' && key === params.get('tab')) ?? 'overview';
  const category = params.get('category');
  const protocols = !!info.categories?.length || info.source === 'historical';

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
    </header>
    <nav className="catalog-tabs" aria-label="Разделы турнира">
      {tabs.map(key => key === 'broadcasts'
        ? <Link key={key} replace prefetch={false} href={sectionHref(event.id, key)}>
            {labels[key]}<span>{info.liveCount}</span>
          </Link>
        : <button key={key} type="button" ref={section === key ? revealItem : undefined}
            aria-current={section === key ? 'page' : undefined}
            onClick={() => window.history.replaceState(null, '', sectionHref(event.id, key, category))}>
            {labels[key]}{key === 'recordings' && <span>{info.recordingCount}</span>}
          </button>)}
    </nav>
    {(info.unavailable || detail.isRefetchError) && <p className="catalog-notice" role="status">Часть данных турнира временно недоступна.</p>}
    <div className="catalog-tab-content" key={section}>
      {section === 'overview' && <Summary event={event} />}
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

export function TournamentPage({ eventId, initialTitle }: { eventId: string; initialTitle?: string }) {
  return <main className="liga-catalog catalog-scroll">
    <div className="catalog-main"><Tournament eventId={eventId} initialTitle={initialTitle} /></div>
  </main>;
}
