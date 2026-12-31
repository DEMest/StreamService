'use client';

import { useQuery } from '@tanstack/react-query';
import { CatalogBack } from '@/components/catalog/CatalogReturn';
import { ArrowSquareOut, CalendarBlank, MapPin, MapTrifold, Play } from '@phosphor-icons/react';
import Link from 'next/link';
import { useTournamentMenu } from '@/components/TournamentMenu';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';
import { useSearchParams } from 'next/navigation';
import { sectionHref, sections } from '@/lib/tournament-sections';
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
  const detail = useQuery({
    queryKey: ['public-event', eventId, 'world'],
    queryFn: ({ signal }) => api.get<Detail>(`/v1/public${eventPath(eventId)}?catalog=world`, { signal }),
    refetchInterval: query => query.state.data?.isLive ? 10_000 : 60_000,
    retry: retryRateLimitedRead,
  });
  if (detail.isPending) return <>{initialTitle && <h1 className="catalog-title">{initialTitle}</h1>}<CatalogLoading label="Загружаем турнир…" /></>;
  const back = <CatalogBack list="/events" />;
  if (detail.error instanceof ApiRequestError && detail.error.status === 404) {
    return <>{back}<p className="catalog-empty" role="status">Турнир недоступен.</p></>;
  }
  const event = detail.data;
  if (!event?.catalog) return <>{back}<CatalogError retry={() => void detail.refetch()} /></>;
  return <TournamentSections event={event} error={detail.isRefetchError} />;
}

function TournamentSections({ event, error }: { event: Detail; error: boolean }) {
  const params = useSearchParams();
  const info = event.catalog!;
  const local = info.source === 'local';
  const tabs = sections(info);
  const section = tabs.find(key => key !== 'broadcasts' && key === params.get('tab')) ?? 'overview';
  const category = params.get('category');
  const protocols = !!info.categories?.length || info.source === 'historical';

  const menu = useTournamentMenu(event, {
    desktop: useCatalogDesktop(false), section,
    fallbackBack: <CatalogBack list="/events" />, status: <EventStatus info={info} />,
    select: key => window.history.replaceState(null, '', sectionHref(event.id, key, category)),
  });
  return <div {...menu.gestures}>
    {menu.toolbar}
    <div className="catalog-tournament-body">
      {menu.sidebar}
      <div className="catalog-tab-content" key={section} data-menu-swipe="">
        <div className="catalog-meta">
          <span><CalendarBlank aria-hidden />{tournamentDates(event)}</span>
          {event.city && <span><MapPin aria-hidden />{event.city}</span>}
          {!!event.sport && <span>{event.sport}</span>}
        </div>
        {(info.unavailable || error) && <p className="catalog-notice" role="status">Часть данных турнира временно недоступна.</p>}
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
    </div>
    {menu.drawer}
  </div>;
}

export function TournamentPage({ eventId, initialTitle }: { eventId: string; initialTitle?: string }) {
  return <main className="liga-catalog catalog-scroll">
    <div className="catalog-main catalog-tournament"><Tournament eventId={eventId} initialTitle={initialTitle} /></div>
  </main>;
}
