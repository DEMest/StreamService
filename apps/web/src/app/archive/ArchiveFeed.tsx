'use client';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';
import { ViewerCollection } from '@/components/catalog/ViewerCollection';
import {
  recordingDetails, RecordingPoster, useRecordings,
} from '@/components/catalog/RecordingPoster';
import Link from 'next/link';
import { formatTime, formatRecordingDate } from '@/lib/playback';
import { useEffect, useState } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { OrgAvatar } from '@/components/OrgAvatar';
import { AdCatalogBanner } from '@/components/AdCatalogBanner';
import { ServiceNotice } from '@/components/ServiceNotice';
import type { ArchiveFeedItem } from '@/lib/types';
import { Monitor, Play, VideoCamera } from '@phosphor-icons/react';

/**
 * Архив — плоский список всех записей всех публичных Stream'ов, от новых к
 * старым (глубина 1: без выбора орги/Stream'а на отдельных экранах). Питается
 * `GET /v1/public/broadcasts`. Клик по карточке ведёт на архивную страницу
 * соответствующего Stream'а с `?broadcast=<id>` — она открывает плеер на
 * нужной записи (см. ArchiveView), так что сам проигрыватель не дублируется.
 */
export function ArchiveFeed({ initialItems, phone = false }: { initialItems?: ArchiveFeedItem[]; phone?: boolean }) {
  const desktop = useCatalogDesktop(phone);
  const [timeZone, setTimeZone] = useState('UTC');
  useEffect(() => setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const query = useRecordings({ initialItems, refresh: true });
  const { data: items, isLoading, isPaused, isError, refetch } = query;

  if (desktop) return (
    <ViewerCollection title="Архив трансляций" placeholder="Запись или организация" notice="archive"
      query={query} items={items} terms={item => [item.title, item.orgName, item.streamName].join(' ')}
      empty={<div role="status" className="catalog-empty">
        <h2>Записей пока нет</h2>
        <Link prefetch={false} href="/streams" className="catalog-action">К трансляциям</Link>
      </div>}>
      {item => <RecordingPoster key={item.id} item={item} timeZone={timeZone} />}
    </ViewerCollection>
  );

  const videos = items ?? [];

  return (
    <div className="min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header phone={phone} />

      <main className="flex-1 max-w-[1400px] mx-auto px-4 sm:px-6 py-8 w-full">
        <ServiceNotice />
        <section>
          <h1 className="mb-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Архив трансляций
          </h1>
          <p className="text-zinc-400 text-sm mb-5">
            Все записи, от новых к старым
          </p>

          <AdCatalogBanner />

          {isPaused && !items && <p role="status" className="py-12 text-center">Ждём подключения к сети…</p>}
          {isLoading && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5" role="status">
              <span className="sr-only">Загружаем записи…</span>
              {Array.from({ length: 8 }).map((_, i) => <SkeletonVideoCard key={i} />)}
            </div>
          )}

          {isError && !items && (
            <p role="alert" className="py-12 text-center text-zinc-400">
              Не удалось загрузить архив. <button className="underline" onClick={() => void refetch()}>Повторить</button>
            </p>
          )}

          {items && videos.length === 0 && (
            <div role="status" className="flex flex-col items-center justify-center gap-3 rounded-2xl
              border border-white/10 bg-surface-elevated py-20">
              <VideoCamera size={40} className="text-zinc-400" aria-hidden />
              <p className="text-lg font-semibold">Записей пока нет</p>
            </div>
          )}

          {videos.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {videos.map((item) => (
                <VideoCard key={item.id} item={item} timeZone={timeZone} />
              ))}
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}

function VideoCard({ item, timeZone }: { item: ArchiveFeedItem; timeZone: string }) {
  const { status, streamLabel, archiveHref, previewSrc } = recordingDetails(item);
  const isReady = status === 'ready';

  return (
    <Link
      href={archiveHref}
      prefetch={false}
      className="group block rounded-xl no-underline focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-[#f7d155]"
    >
      <article
        className={`rounded-xl overflow-hidden border transition-all duration-200 ${
          isReady ? 'active:scale-[0.99]' : ''
        } bg-surface-elevated border-zinc-800/50 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/20`}
      >
        <div className="relative aspect-video bg-zinc-900 overflow-hidden">
          {item.hasPreview ? (
            <ThumbnailImage src={previewSrc} />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Monitor size={48} className="text-zinc-800" weight="thin" />
            </div>
          )}
          {isReady && item.recording?.duration && (
            <span className="absolute bottom-2 right-2 px-1.5 py-0.5 bg-black/80 text-zinc-300 text-[0.65rem] font-mono rounded">
              {formatTime(item.recording.duration)}
            </span>
          )}
          {isReady ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
              <div className="w-12 h-12 rounded-full bg-black/60 flex items-center justify-center">
                <Play size={24} weight="fill" className="text-white" />
              </div>
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-900/90 border border-zinc-700/50 rounded-full">
                {status === 'processing' && <div className="w-3 h-3 border-2 border-zinc-600 border-t-zinc-300 rounded-full animate-spin" />}
                <span className="text-zinc-300 text-xs">{status === 'processing' ? 'Подготовка' : 'Запись недоступна'}</span>
              </div>
            </div>
          )}
        </div>

        <div className="p-4">
          <div className={`font-semibold text-sm transition-colors ${isReady ? 'text-zinc-100 group-hover:text-white' : 'text-zinc-400'}`}>
            {item.title}
          </div>
          <div className="text-zinc-500 text-xs mt-0.5">{formatRecordingDate(item.startedAt, timeZone)}</div>
          <div className="flex items-center gap-1.5 mt-2.5">
            <OrgAvatar orgSlug={item.orgSlug} orgName={item.orgName} size={18} />
            <span className="text-zinc-400 text-xs truncate">
              {item.orgName}
              {streamLabel && <span className="text-zinc-600"> · {streamLabel}</span>}
            </span>
          </div>
        </div>
      </article>
    </Link>
  );
}

function ThumbnailImage({ src }: { src: string }) {
  const [error, setError] = useState(false);
  return error ? (
    <div className="absolute inset-0 flex items-center justify-center">
      <Monitor size={48} className="text-zinc-800" weight="thin" />
    </div>
  ) : (
    <img
      src={src}
      alt=""
      onError={() => setError(true)}
      className="absolute inset-0 w-full h-full object-cover"
    />
  );
}

function SkeletonVideoCard() {
  return (
    <div className="rounded-xl overflow-hidden bg-surface-elevated border border-zinc-800/50 animate-pulse">
      <div className="aspect-video bg-zinc-800" />
      <div className="p-4 space-y-2">
        <div className="h-4 bg-zinc-800 rounded w-3/4" />
        <div className="h-3 bg-zinc-800/60 rounded w-1/2" />
        <div className="h-3 bg-zinc-800/60 rounded w-1/3 mt-2.5" />
      </div>
    </div>
  );
}
