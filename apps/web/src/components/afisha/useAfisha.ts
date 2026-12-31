'use client';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import type { ArchiveFeedItem } from '@/lib/types';
import { useEventPages, eventCards, type EventPage } from '@/app/events/useEventPages';
import { useRecordings } from '@/components/catalog/RecordingPoster';
import { eventCard, liveCard, recordingCards } from './cards';

type LivePage = ApiSchemas['LiveStreamPageDto'];
export type InitialFeed = {
  events?: EventPage;
  streams?: LivePage;
  archive?: ArchiveFeedItem[];
  fetchedAt?: number;
};

export function useAfisha({
  events: initialEvents,
  streams: initialStreams,
  archive: initialArchive,
  fetchedAt,
}: InitialFeed = {}) {
  const tournaments = useEventPages(
    { catalog: 'world', source: 'local', limit: 16 },
    true,
    fetchedAt,
    initialEvents
  );
  const live = useQuery({
    queryKey: ['public-live-streams', 'home'],
    queryFn: ({ signal }) => api.get<LivePage>('/v1/public/streams/live?limit=3', { signal }),
    initialData: initialStreams,
    initialDataUpdatedAt: fetchedAt,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: retryRateLimitedRead,
  });
  const archive = useRecordings({ initialItems: initialArchive });
  const events = useMemo(() => eventCards(tournaments.data).map(eventCard), [tournaments.data]);
  const streams = useMemo(
    () => (live.isError ? [] : (live.data?.items.map(liveCard) ?? [])),
    [live.data, live.isError]
  );
  const recordings = useMemo(() => recordingCards(archive.data ?? []), [archive.data]);
  const unavailable = tournaments.data?.pages[0]?.coverage?.unavailable.includes('local');
  const errors = [
    (tournaments.isError || unavailable) && 'турниры',
    live.isError && 'эфиры',
    archive.isError && 'архив',
  ].filter(Boolean);
  const pending = [tournaments, live, archive].some((q) => q.isPending);
  const refresh = () => {
    void tournaments.refetch();
    void live.refetch();
    void archive.refetch();
  };
  return { events, streams, recordings, errors, pending, refresh };
}
