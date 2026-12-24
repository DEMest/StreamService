'use client';
import { useState } from 'react';
import Link from 'next/link';
import { watchPath } from '@/lib/watch-path';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { API_BASE } from '@/lib/types';
import { sectionHref } from '@/lib/tournament-sections';
import { ordered, type Preset } from '@/lib/viewer-layout';
import { Header } from '@/components/Header';
import { OrgCanvasPlayer, type CanvasTile } from '@/components/OrgCanvasPlayer';
import { OrgAvatar } from '@/components/OrgAvatar';
import { CatalogError, CatalogLoading } from './catalog/CatalogStates';
import { CoverPhoto, VideoCover } from './catalog/VideoCover';
import { ArrowLeft, Play, SquaresFour, TelevisionSimple, VideoCamera } from '@phosphor-icons/react';

interface OrgOverviewStream {
  streamSlug: string;
  streamName: string;
  isLive: boolean;
  hlsUrl?: string;
  previewMode: string;
  hasCustomPreview: boolean;
  tournaments?: ApiSchemas['LiveTournamentDto'][];
}

interface OrgOverviewDto {
  orgSlug: string;
  orgName: string;
  orgDescription: string | null;
  hasImage: boolean;
  streams: OrgOverviewStream[];
  overviewLayout?: { preset: Preset; slugs: string[] };
}

type TournamentGroup = ApiSchemas['LiveTournamentDto'] & { streams: OrgOverviewStream[] };

function groupStreams(streams: OrgOverviewStream[], archive: boolean) {
  const groups = new Map<string, TournamentGroup>();
  const separate: OrgOverviewStream[] = [];
  for (const stream of streams) {
    if (archive || !stream.isLive || !stream.tournaments?.length) {
      separate.push(stream);
      continue;
    }
    for (const tournament of stream.tournaments) {
      const group = groups.get(tournament.id) ?? { ...tournament, streams: [] };
      group.streams.push(stream);
      groups.set(tournament.id, group);
    }
  }
  const tournaments = Array.from(groups.values()).sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  return { tournaments, separate };
}

function thumbnail(org: string, stream: OrgOverviewStream) {
  if (!stream.streamSlug || !(stream.isLive || stream.hasCustomPreview)) return null;
  return `${API_BASE}/v1/public/orgs/${encodeURIComponent(org)}/streams/${encodeURIComponent(stream.streamSlug)}/thumbnail`;
}

function TournamentCover({ org, group }: { org: string; group: TournamentGroup }) {
  const { id, title, streams } = group;
  const preview = streams.slice(0, 4);
  const channels = streams.filter(stream => stream.streamSlug);
  return <article className="org-tournament">
    <Link href={sectionHref(id, 'broadcasts')} prefetch={false} aria-label={`Смотреть турнир · ${title}`}>
      <span className="catalog-media org-mosaic" data-size={preview.length}>
        {preview.map(stream => <span className="org-tile" key={stream.streamSlug}>
          <CoverPhoto src={thumbnail(org, stream)} fallback={<VideoCamera aria-hidden />} />
        </span>)}
        <span className="catalog-stamp" data-status="broadcasting">
          <span className="catalog-air-dot" aria-hidden />В эфире
        </span>
      </span>
      <div className="org-tournament-title">
        <h2>{title}</h2>
        <span className="catalog-action"><Play weight="fill" aria-hidden />Смотреть турнир</span>
      </div>
    </Link>
    {!!channels.length && <nav className="catalog-buttons" aria-label={`Отдельные трансляции · ${title}`}>
      {channels.map(stream => (
        <Link key={stream.streamSlug} className="catalog-outline" prefetch={false} href={watchPath(org, stream.streamSlug)}>
          <VideoCamera aria-hidden />{stream.streamName || stream.streamSlug}
        </Link>
      ))}
    </nav>}
  </article>;
}

export function OrgOverview({ orgSlug, archiveMode = false }: {
  orgSlug: string;
  archiveMode?: boolean;
}) {
  const [canvasMode, setCanvasMode] = useState(false);

  const { data: org, isLoading, isPaused, isError, refetch } = useQuery({
    queryKey: ['org-overview', orgSlug],
    queryFn: () => api.get<OrgOverviewDto>(`/v1/public/orgs/${orgSlug}`),
    refetchInterval: canvasMode ? 5_000 : 15_000,
  });

  const liveStreams = (org?.streams ?? []).filter((s): s is OrgOverviewStream & CanvasTile => s.isLive && !!s.hlsUrl);
  const { tournaments, separate } = groupStreams(org?.streams ?? [], archiveMode);
  const singleTournament = tournaments.length === 1 && tournaments[0].streams.length === liveStreams.length;
  const showPlayer = !archiveMode && canvasMode && liveStreams.length > 0;

  return (
    <div className="viewer-page min-h-[100dvh]">
      <Header />
      <main className="liga-catalog catalog-main viewer-org">
        <div className="catalog-strip org-toolbar">
          <Link className="catalog-link" prefetch={false} href="/organizations">
            <ArrowLeft aria-hidden />Все организации
          </Link>
          <nav className="catalog-chips" aria-label="Разделы организации">
            <Link prefetch={false} href={`/watch/${orgSlug}`} aria-current={!archiveMode ? 'page' : undefined}>Трансляции</Link>
            <Link prefetch={false} href={`/watch/${orgSlug}?view=archive`} aria-current={archiveMode ? 'page' : undefined}>Архив</Link>
          </nav>
        </div>
        <div className="org-heading">
          <div className="flex items-center gap-3 min-w-0">
            <OrgAvatar orgSlug={orgSlug} orgName={org?.orgName} hasImage={org?.hasImage}
              size={44} live={!archiveMode && liveStreams.length > 0} />
            <h1 className="min-w-0">{org?.orgName ?? orgSlug}</h1>
          </div>
          {!archiveMode && ((!singleTournament && liveStreams.length >= 2) || showPlayer) && (
            <button type="button" onClick={() => setCanvasMode(v => !v)} aria-expanded={showPlayer}
              className={tournaments.length ? 'catalog-outline' : 'catalog-action'}>
              <SquaresFour weight="fill" aria-hidden />
              {showPlayer ? 'Скрыть общий вид' : `Смотреть все вместе (${liveStreams.length})`}
            </button>
          )}
        </div>
        {archiveMode && <p className="mb-3">Записи прошедших трансляций</p>}
        {org?.orgDescription && <p className="mb-6">{org.orgDescription}</p>}

        {isLoading && <CatalogLoading compact label="Загружаем трансляции…" />}
        {!org && (isPaused ? <p className="catalog-note" role="status">Ждём подключения к сети…</p>
          : isError && <CatalogError retry={() => void refetch()} />)}

        {!isLoading && org && (org?.streams.length ?? 0) === 0 && (
          <div className="viewer-media-empty" role="status">
            <TelevisionSimple size={40} aria-hidden />
            <p>У организации пока нет трансляций</p>
          </div>
        )}

        {showPlayer && <div className="mb-8">
          <OrgCanvasPlayer key={orgSlug} preset={org?.overviewLayout?.preset}
            tiles={ordered(liveStreams, org?.overviewLayout?.slugs, tile => tile.streamSlug)} />
        </div>}

        {!!tournaments.length && <section className="org-tournaments" aria-label="Турниры в эфире">
          {tournaments.map(group => <TournamentCover key={group.id} org={orgSlug} group={group} />)}
        </section>}
        {!!tournaments.length && !!separate.length && <h2>Другие трансляции</h2>}
        {!!separate.length && (
          <div key={archiveMode ? 'archive' : 'streams'}
            className="catalog-grid">
            {separate.map((s) => {
              const streamHref = watchPath(orgSlug, s.streamSlug);
              const archiveHref = `${streamHref}/archive`;
              // У старого потока без slug нет отдельной страницы эфира.
              const archive = archiveMode || !s.streamSlug;
              return <article key={s.streamSlug} className="catalog-poster">
                <Link prefetch={false} href={archive ? archiveHref : streamHref}>
                  <VideoCover src={thumbnail(orgSlug, s)}
                    status={archive ? 'archive' : s.isLive ? 'live' : 'offline'} />
                  <strong>{s.streamName || s.streamSlug || org?.orgName || orgSlug}</strong>
                </Link>
              </article>;
            })}
          </div>
        )}
      </main>
    </div>
  );
}
