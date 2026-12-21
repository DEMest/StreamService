'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { API_BASE, type ArchiveFeedItem } from '@/lib/types';
import { formatTime, formatRecordingDate, recordingStatus } from '@/lib/playback';
import { watchPath } from '@/lib/watch-path';
import { VideoCover } from './VideoCover';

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

type RecordingItem = Omit<ArchiveFeedItem, 'description'>;

export function recordingDetails(item: RecordingItem) {
  const status = recordingStatus(item.recording?.status);
  // Дефолтный Stream орги (slug='') не несёт собственного названия — подпись
  // сокращается до одной орги, чтобы не показывать пустую вторую строку.
  const streamLabel = item.streamSlug !== '' ? (item.streamName || item.streamSlug) : null;
  const archiveHref = `${watchPath(item.orgSlug, item.streamSlug)}/archive?broadcast=${encodeURIComponent(item.id)}`;
  const previewSrc = item.streamSlug === ''
    ? `${API_BASE}/v1/public/orgs/${item.orgSlug}/broadcasts/${item.id}/preview`
    : `${API_BASE}/v1/public/orgs/${item.orgSlug}/streams/${item.streamSlug}/broadcasts/${item.id}/preview`;

  return { status, streamLabel, archiveHref, previewSrc };
}

export function RecordingPoster({ item, timeZone, lead = false }: {
  item: RecordingItem; timeZone?: string; lead?: boolean;
}) {
  const { status, streamLabel, archiveHref, previewSrc } = recordingDetails(item);
  const duration = item.recording?.duration;
  const title = item.title || streamLabel || item.orgName;
  const cover = <VideoCover src={item.hasPreview ? previewSrc : null}
    status={status} prominent={lead}
    duration={status === 'ready' && duration && duration > 0 ? formatTime(duration) : undefined}
    caption={lead ? [item.orgName, title !== item.orgName && title].filter(Boolean).join(' · ') : undefined} />;

  if (lead) return <Link className="catalog-media-link" prefetch={false} href={archiveHref}>{cover}</Link>;
  const content = <>
    {cover}
    <strong>{title}</strong>
    <span>{[item.orgName, streamLabel !== title && streamLabel].filter(Boolean).join(' · ')}</span>
    {timeZone && <time dateTime={item.startedAt}>{formatRecordingDate(item.startedAt, timeZone)}</time>}
  </>;
  return <article className="catalog-poster">
    {status === 'failed' ? content : <Link href={archiveHref} prefetch={false}>{content}</Link>}
  </article>;
}

export function RecentRecording({ fallback }: { fallback: React.ReactNode }) {
  // Одна фотография для первого экрана. Повторный опрос нужен только на вкладке архива.
  const { data } = useRecordings();
  const recent = data?.find(item => item.hasPreview && item.recording?.status === 'ready');
  return recent ? <RecordingPoster item={recent} lead /> : <>{fallback}</>;
}
