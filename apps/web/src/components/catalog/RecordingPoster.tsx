'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { API_BASE, type ArchiveFeedItem } from '@/lib/types';
import { formatTime, formatRecordingDate, recordingStatus } from '@/lib/playback';
import { archivePath } from '@/lib/watch-path';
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
  const archiveHref = archivePath(item.orgSlug, item.streamSlug, item.id);
  const previewSrc = item.streamSlug === ''
    ? `${API_BASE}/v1/public/orgs/${item.orgSlug}/broadcasts/${item.id}/preview`
    : `${API_BASE}/v1/public/orgs/${item.orgSlug}/streams/${item.streamSlug}/broadcasts/${item.id}/preview`;

  return { status, streamLabel, archiveHref, previewSrc };
}

export function RecordingPoster({ item, timeZone }: {
  item: RecordingItem; timeZone?: string;
}) {
  const { status, streamLabel, archiveHref, previewSrc } = recordingDetails(item);
  const duration = item.recording?.duration;
  const title = item.title || streamLabel || item.orgName;
  const cover = <VideoCover src={item.hasPreview ? previewSrc : null}
    status={status}
    duration={status === 'ready' && duration && duration > 0 ? formatTime(duration) : undefined} />;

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
