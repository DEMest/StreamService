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
    const sameWindow = card.startedAt === startedAt && card.endedAt === endedAt;
    cards.set(id, {
      ...card, revision, status, startedAt, endedAt, redScore, blueScore, recentActions,
      recording: sameWindow ? card.recording : null,
    });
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

function recordingInterval(endedAt?: string | null) {
  if (!endedAt) return false;
  const age = Date.now() - Date.parse(endedAt);
  if (age >= 48 * 60 * 60_000) return false;
  return age < 5 * 60_000 ? 10_000 : 60_000;
}

// Готовность записи не меняет revision табло. Свежий ответ ленты важнее старого
// результата опроса, в том числе когда доступ к записи закрыли.
export function useBoutRecording(eventId: string, bout: BoutCard | undefined, checkedAt: number | undefined, visible: boolean) {
  const pending = bout?.status === 'finished' && !bout.recording && bout.startedAt && bout.endedAt
    ? bout : undefined;
  const interval = recordingInterval(pending?.endedAt);
  const { data } = useQuery({
    queryKey: ['bout-recording', eventId, pending?.id, pending?.startedAt, pending?.endedAt, checkedAt],
    enabled: visible && !!interval,
    initialData: null,
    initialDataUpdatedAt: checkedAt ?? 0,
    queryFn: async ({ signal }) => {
      if (!pending) return null;
      const url = `/v1/public/events/${encodeURIComponent(eventId)}/bouts?boutId=${encodeURIComponent(pending.id)}&limit=1`;
      const { items: [card] } = await api.get<ApiSchemas['BoutFeedPageDto']>(url, { signal });
      return card?.id === pending.id && card.status === 'finished'
        && card.startedAt === pending.startedAt && card.endedAt === pending.endedAt
        ? card.recording : null;
    },
    retry: false,
    staleTime: (query) => query.state.data ? Infinity : interval || 0,
    refetchInterval: (query) => query.state.data ? false : recordingInterval(pending?.endedAt),
  });
  return pending && data ? { ...pending, recording: data } : bout;
}
