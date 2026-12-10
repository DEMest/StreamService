'use client';

import { useQuery } from '@tanstack/react-query';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { usePublicScoreboard } from './usePublicScoreboard';

type BoutCard = ApiSchemas['BoutCardDto'];

export function useBoutCards(eventId: string, rows: readonly BoutCard[]): BoutCard[] {
  const { bouts: latest } = usePublicScoreboard(eventId);
  const cards = new Map<string, BoutCard>();
  for (const row of rows) {
    const card = cards.get(row.id);
    if (!card || row.revision >= card.revision) cards.set(row.id, row);
  }

  cards.forEach((card, id) => {
    const update = latest.get(id);
    if (!update || update.revision <= card.revision) return;
    const { revision, status, startedAt, endedAt, redScore, blueScore, recentActions } = update;
    cards.set(id, { ...card, revision, status, startedAt, endedAt, redScore, blueScore, recentActions });
  });

  const media = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public/events/${encodeURIComponent(eventId)}`),
    enabled: Array.from(cards.values()).some(({ status }) => status === 'live'),
    // Изменение привязки ковра и публикация HLS не отправляют событие табло.
    refetchInterval: 3_000,
    retry: false,
  });
  const venues = new Map(media.data?.venues.map((venue) => [venue.id, venue]));
  const unavailable = media.error instanceof ApiRequestError && media.error.status === 404;

  return Array.from(cards.values(), (card) => {
    const venue = venues.get(card.venueId);
    if (card.status !== 'live' || unavailable || (media.data && venue?.liveBout?.id !== card.id)) {
      return { ...card, hlsUrl: null, thumbnailUrl: null };
    }
    if (!venue) return card;
    const { hlsUrl, thumbnailUrl, quad } = venue;
    return { ...card, hlsUrl, thumbnailUrl, quad };
  });
}
