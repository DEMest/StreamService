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

interface StreamUrlDto {
  hlsUrl: string;
  feedMode: 'single' | 'composite';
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

  const liveStreams = (org?.streams ?? []).filter((s) => s.isLive);

  // Fetch hlsUrl for each live stream only when canvas mode is on.
  //
  // Своего таймера у батча нет намеренно: адреса плейлистов детерминированы, и
  // пока состав живых стримов не изменился, повтор вернул бы ровно то же самое.
  // Обновляется он от данных — список слагов входит в queryKey, поэтому
  // опрос `org-overview` выше, заметив новый или погасший стрим,
  // сам меняет ключ и react-query тянет плитки заново.
  //
  // Promise.allSettled (не Promise.all) — намеренно: если ОДИН стрим успел
  // уйти в офлайн между опросом каталога (liveStreams выше) и этим запросом,
  // его getStreamUrl() кинет 404. Promise.all уронил бы ВЕСЬ батч и скрыл холст
  // целиком у зрителя, хотя остальные камеры живы — просто отфильтровываем
  // неудачный стрим. Ушедший в офлайн стрим следующий опрос `org-overview`
  // уберёт из liveStreams, ключ сменится, и батч пересоберётся уже без него.
  const { data: canvasTiles } = useQuery({
    queryKey: ['org-canvas-tiles', orgSlug, liveStreams.map((s) => s.streamSlug).join(',')],
    queryFn: async () => {
      const results = await Promise.allSettled(
        liveStreams.map(async (s) => {
          const info = await api.get<StreamUrlDto>(`/v1/public/orgs/${orgSlug}/streams/${s.streamSlug}/stream`);
          return { streamSlug: s.streamSlug, streamName: s.streamName, hlsUrl: info.hlsUrl } as CanvasTile;
        }),
      );
      return results
        .filter((r): r is PromiseFulfilledResult<CanvasTile> => r.status === 'fulfilled')
        .map((r) => r.value);
    },
    enabled: !archiveMode && canvasMode && liveStreams.length >= 2,
  });

  return (
    <div className="viewer-page min-h-[100dvh] bg-surface-primary text-zinc-200">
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
        <div className="flex items-center gap-3 mb-1">
          <OrgAvatar
            orgSlug={orgSlug}
            orgName={org?.orgName}
            hasImage={org?.hasImage}
            size={44}
            live={!archiveMode && liveStreams.length > 0}
          />
          <h1 className="text-xl font-semibold text-zinc-50 tracking-tight">
            {org?.orgName ?? orgSlug}
          </h1>
        </div>
        {archiveMode && <p className="text-zinc-500 text-sm mb-3">Записи прошедших трансляций</p>}
        {org?.orgDescription && <p className="text-zinc-500 text-sm mb-6">{org.orgDescription}</p>}

        {isLoading && <CatalogLoading compact label="Загружаем трансляции…" />}
        {!org && (isPaused ? <p className="catalog-note" role="status">Ждём подключения к сети…</p>
          : isError && <CatalogError retry={() => void refetch()} />)}

        {!isLoading && org && (org?.streams.length ?? 0) === 0 && (
          <div className="flex flex-col items-center justify-center py-24 gap-3 opacity-50">
            <TelevisionSimple size={48} className="text-zinc-700" weight="thin" />
            <p className="text-zinc-500 text-sm">У организации пока нет трансляций</p>
          </div>
        )}

        {!archiveMode && liveStreams.length >= 2 && (
          <div className="mb-6">
            <button
              onClick={() => setCanvasMode((v) => !v)}
              aria-expanded={canvasMode}
              className="viewer-primary inline-flex items-center gap-2 px-4 py-2 bg-brand hover:bg-brand-hover text-white text-sm font-medium rounded-lg transition-all active:scale-[0.98] cursor-pointer"
            >
              <Play size={16} weight="fill" />
              {canvasMode ? 'Скрыть общий вид' : `Смотреть все вместе (${liveStreams.length} лайв)`}
            </button>
          </div>
        )}

        {!archiveMode && canvasMode && canvasTiles && canvasTiles.length >= 2 && (
          <div className="mb-8">
            <OrgCanvasPlayer preset={org?.overviewLayout?.preset}
              tiles={ordered(canvasTiles, org?.overviewLayout?.slugs, tile => tile.streamSlug)} />
          </div>
        )}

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
