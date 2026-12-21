'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Broadcast, MapTrifold, UsersThree, VideoCamera } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { CatalogLoading } from '@/components/catalog/CatalogStates';
import { EventImage } from '@/components/catalog/EventCover';
import { VideoCover } from '@/components/catalog/VideoCover';
import { RecentRecording } from '@/components/catalog/RecordingPoster';
import { eventPath, type CatalogEvent } from '@/lib/catalog';
import { watchPath } from '@/lib/watch-path';
import { tournamentDates } from '@/lib/tournament';
import { useEventPages, type EventPage } from '../events/useEventPages';

type LivePage = ApiSchemas['LiveStreamPageDto'];

function LoadingState({ label, pending, retry }: { label: string; pending: boolean; retry: () => void }) {
  if (pending) return <CatalogLoading compact label={`Загружаем ${label}…`} />;
  return (
    <p role="alert" className="catalog-note">
      Не удалось загрузить {label}.{' '}
      <button type="button" className="underline underline-offset-4" onClick={retry}>Повторить</button>
    </p>
  );
}

export default function HomeOverview({ events, streams: initialStreams, fetchedAt }: {
  events: { live?: EventPage; upcoming?: EventPage; archive?: EventPage };
  streams?: LivePage;
  fetchedAt: number;
}) {
  const current = useEventPages({ mode: 'live', limit: 3 }, true, fetchedAt, events.live);
  const showUpcoming = current.data?.pages[0].items.length === 0;
  const upcoming = useEventPages({ mode: 'upcoming', limit: 3 }, showUpcoming, fetchedAt, events.upcoming);
  const showArchive = showUpcoming && upcoming.data?.pages[0].items.length === 0;
  const archive = useEventPages({ mode: 'archive', limit: 3 }, showArchive, fetchedAt, events.archive);
  const tournaments = showArchive ? archive : showUpcoming ? upcoming : current;
  const recent = tournaments.data?.pages[0]?.items;
  const live = useQuery({
    queryKey: ['public-live-streams', 'home'],
    queryFn: ({ signal }) => api.get<LivePage>('/v1/public/streams/live?limit=3', { signal }),
    initialData: initialStreams,
    initialDataUpdatedAt: fetchedAt,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: retryRateLimitedRead,
  });

  const streams = live.data?.items;
  const onAir = streams?.[0];
  const headliner = !onAir && recent?.[0];
  const moreEvents = headliner ? recent?.slice(1) : recent;
  const moreStreams = streams?.slice(1);
  return <div className="liga-catalog catalog-main viewer-home">
    <section className="catalog-lead viewer-lead">
      <div>
        <p className="catalog-kicker">Liga Live</p>
        <h1 className="catalog-title">Прямые трансляции и записи турниров</h1>
        <p className="catalog-meta">Следите за счётом на коврах, находите спортсменов и пересматривайте схватки.</p>
        <div className="catalog-buttons">
          <Link prefetch={false} href="/events" className="catalog-action">Все турниры <ArrowRight weight="bold" aria-hidden /></Link>
          <Link prefetch={false} href="/archive" className="catalog-outline">Архив записей</Link>
        </div>
      </div>
      {onAir ? <StreamLink stream={onAir} updatedAt={live.dataUpdatedAt} lead />
        : headliner ? <TournamentLink event={headliner} lead />
        : <RecentRecording fallback={<div className="catalog-art" aria-hidden><VideoCamera size="22%" weight="light" /></div>} />}
    </section>
    {!streams && <LoadingState label="эфиры" pending={live.isPending} retry={() => void live.refetch()} />}
    {!!moreStreams?.length && <section>
      <div className="catalog-section"><h2>Другие трансляции</h2></div>
      <div className="catalog-grid">
        {moreStreams.map(stream => <article key={`${stream.orgSlug}/${stream.streamSlug}`} className="catalog-poster">
          <StreamLink stream={stream} updatedAt={live.dataUpdatedAt} />
        </article>)}
      </div>
    </section>}
    {!recent && <LoadingState label="турниры" pending={tournaments.isPending} retry={() => void tournaments.refetch()} />}
    {!!moreEvents?.length && <section>
      <div className="catalog-section">
        <h2>{headliner ? 'Другие турниры' : 'Турниры'}</h2>
        <Link className="catalog-link" prefetch={false} href="/events">Все турниры <ArrowRight aria-hidden /></Link>
      </div>
      <div className="catalog-grid">
        {moreEvents.map(event => <article key={event.id} className="catalog-poster">
          <TournamentLink event={event} />
        </article>)}
      </div>
    </section>}
    <nav className="catalog-grid viewer-shortcuts" aria-label="Зрителям">
      <Link prefetch={false} href="/streams">
        <Broadcast aria-hidden />
        <span><strong>Прямой эфир</strong><small>{streams?.length === 0 ? 'Сейчас эфиров нет' : 'Все трансляции'}</small></span>
        <ArrowUpRight aria-hidden />
      </Link>
      <Link prefetch={false} href="/map">
        <MapTrifold aria-hidden />
        <span><strong>Карта турниров</strong><small>{recent?.length === 0 ? 'Пока нет турниров' : 'Найти соревнования рядом'}</small></span>
        <ArrowUpRight aria-hidden />
      </Link>
      <Link prefetch={false} href="/athletes">
        <UsersThree aria-hidden />
        <span><strong>Спортсмены</strong><small>Профили и результаты</small></span>
        <ArrowUpRight aria-hidden />
      </Link>
    </nav>
  </div>;
}

function StreamLink({ stream, updatedAt, lead }: {
  stream: LivePage['items'][number]; updatedAt: number; lead?: boolean;
}) {
  const href = watchPath(stream.orgSlug, stream.streamSlug);
  const title = stream.streamName || stream.streamSlug || stream.orgName;
  return <Link href={href} prefetch={false} className="catalog-media-link">
    <VideoCover retryAt={updatedAt} src={stream.thumbnailUrl} status="live" prominent={lead}
      caption={lead ? [stream.orgName, title !== stream.orgName && title].filter(Boolean).join(' · ') : undefined} />
    {!lead && <><strong>{title}</strong><span>{stream.orgName}</span></>}
  </Link>;
}

function TournamentLink({ event, lead }: { event: CatalogEvent; lead?: boolean }) {
  const date = tournamentDates(event).replace(/[\u00a0\u202f]/g, ' ');
  const info = [date, event.city, event.sport].filter(Boolean).join(' · ');
  return <Link className="catalog-media-link" prefetch={false} href={eventPath(event.id)}>
    <span className="catalog-media viewer-cover">
      <EventImage event={event} prominent={lead} />
      <span className="catalog-stamp">
        {event.isLive ? 'Идёт турнир' : event.status === 'finished' ? 'Завершён' : 'Скоро'}
      </span>
      {lead && <span className="catalog-mats">{event.title} · {info}</span>}
    </span>
    {!lead && <><strong>{event.title}</strong><span>{info}</span></>}
  </Link>;
}
