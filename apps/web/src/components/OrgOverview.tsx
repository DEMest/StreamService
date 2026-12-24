'use client';
import { useState } from 'react';
import Link from 'next/link';
import { watchPath } from '@/lib/watch-path';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ordered, type Preset } from '@/lib/viewer-layout';
import { Header } from '@/components/Header';
import { OrgCanvasPlayer, type CanvasTile } from '@/components/OrgCanvasPlayer';
import { OrgAvatar } from '@/components/OrgAvatar';
import { CatalogError, CatalogLoading } from './catalog/CatalogStates';
import { VideoCover } from './catalog/VideoCover';
import { ArrowLeft, Play, TelevisionSimple } from '@phosphor-icons/react';

interface OrgOverviewStream {
  streamSlug: string;
  streamName: string;
  isLive: boolean;
  hlsUrl?: string;
  previewMode: string;
  hasCustomPreview: boolean;
}

interface OrgOverviewDto {
  orgSlug: string;
  orgName: string;
  orgDescription: string | null;
  hasImage: boolean;
  streams: OrgOverviewStream[];
  overviewLayout?: { preset: Preset; slugs: string[] };
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';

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
        <div className="flex items-center gap-3 mb-4">
          <OrgAvatar
            orgSlug={orgSlug}
            orgName={org?.orgName}
            hasImage={org?.hasImage}
            size={44}
            live={!archiveMode && liveStreams.length > 0}
          />
          <h1 className="min-w-0">
            {org?.orgName ?? orgSlug}
          </h1>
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

        {!archiveMode && (liveStreams.length >= 2 || showPlayer) && (
          <div className="mb-6">
            <button
              onClick={() => setCanvasMode((v) => !v)}
              aria-expanded={canvasMode}
              className="viewer-primary inline-flex items-center gap-2 px-5 py-3 transition-colors active:scale-[0.98]"
            >
              <Play size={16} weight="fill" className="shrink-0" aria-hidden />
              {canvasMode ? 'Скрыть общий вид' : `Смотреть все вместе (${liveStreams.length} лайв)`}
            </button>
          </div>
        )}

        {showPlayer && <div className="mb-8">
          <OrgCanvasPlayer key={orgSlug} preset={org?.overviewLayout?.preset}
            tiles={ordered(liveStreams, org?.overviewLayout?.slugs, tile => tile.streamSlug)} />
        </div>}

        {(org?.streams.length ?? 0) > 0 && (
          <div key={archiveMode ? 'archive' : 'streams'}
            className="catalog-grid">
            {org!.streams.map((s) => {
              const thumbUrl = s.isLive || s.hasCustomPreview
                ? `${API_BASE}/v1/public/orgs/${orgSlug}/streams/${s.streamSlug}/thumbnail`
                : null;
              const streamHref = watchPath(orgSlug, s.streamSlug);
              const archiveHref = `${streamHref}/archive`;
              // У старого потока без slug нет отдельной страницы эфира.
              const archive = archiveMode || !s.streamSlug;
              return <article key={s.streamSlug} className="catalog-poster">
                <Link prefetch={false} href={archive ? archiveHref : streamHref}>
                  <VideoCover src={s.streamSlug ? thumbUrl : null}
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
