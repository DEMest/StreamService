'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { API_BASE, type ArchiveFeedItem } from '@/lib/types';
import { VideoCover } from './VideoCover';

export function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds <= 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatDate(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone });
}

export function useRecordings({ initialItems, refresh = false }: {
  initialItems?: ArchiveFeedItem[];
  refresh?: boolean;
} = {}) {
  return useQuery({
    queryKey: ['global-archive'],
    queryFn: async ({ signal }) => (await api.get<ArchiveFeedItem[]>('/v1/public/broadcasts', { signal }))
      .filter(item => item.recording),
    initialData: initialItems,
    retry: retryRateLimitedRead,
    staleTime: 30_000,
    refetchInterval: refresh ? 30_000 : false,
  });
}

export function recordingDetails(item: ArchiveFeedItem) {
  const isReady = item.recording?.status === 'ready';
  // Дефолтный Stream орги (slug='') не несёт собственного названия — подпись
  // сокращается до одной орги, чтобы не показывать пустую вторую строку.
  const streamLabel = item.streamSlug !== '' ? (item.streamName || item.streamSlug) : null;
  // Пустой streamSlug — отдельный роут-сосед (см. ArchiveView): пустой
  // URL-сегмент между двумя `/` не матчится Express'ом на бэкенде.
  const archiveHref = item.streamSlug === ''
    ? `/watch/${item.orgSlug}/archive?broadcast=${item.id}`
    : `/watch/${item.orgSlug}/${item.streamSlug}/archive?broadcast=${item.id}`;
  const previewSrc = item.streamSlug === ''
    ? `${API_BASE}/v1/public/orgs/${item.orgSlug}/broadcasts/${item.id}/preview`
    : `${API_BASE}/v1/public/orgs/${item.orgSlug}/streams/${item.streamSlug}/broadcasts/${item.id}/preview`;

  return { isReady, streamLabel, archiveHref, previewSrc };
}

export function RecordingPoster({ item, timeZone, lead = false }: {
  item: ArchiveFeedItem; timeZone?: string; lead?: boolean;
}) {
  const { isReady, streamLabel, archiveHref, previewSrc } = recordingDetails(item);
  const duration = item.recording?.duration;
  const title = item.title || streamLabel || item.orgName;
  const cover = <VideoCover src={item.hasPreview ? previewSrc : null}
    status={isReady ? 'ready' : 'processing'} prominent={lead}
    duration={isReady && duration && duration > 0 ? formatTime(duration) : undefined}
    caption={lead ? [item.orgName, title !== item.orgName && title].filter(Boolean).join(' · ') : undefined} />;

  if (lead) return <Link className="catalog-media-link" prefetch={false} href={archiveHref}>{cover}</Link>;
  return <article className="catalog-poster">
    <Link href={archiveHref} prefetch={false}>
      {cover}
      <strong>{title}</strong>
      <span>{[item.orgName, streamLabel !== title && streamLabel].filter(Boolean).join(' · ')}</span>
      {timeZone && <time dateTime={item.startedAt}>{formatDate(item.startedAt, timeZone)}</time>}
    </Link>
  </article>;
}

export function RecentRecording({ fallback }: { fallback: React.ReactNode }) {
  // Одна фотография для первого экрана. Повторный опрос нужен только на вкладке архива.
  const { data } = useRecordings();
  const recent = data?.find(item => item.hasPreview && item.recording?.status === 'ready');
  return recent ? <RecordingPoster item={recent} lead /> : <>{fallback}</>;
}
