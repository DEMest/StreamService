'use client';

import { useEffect } from 'react';
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { ApiRequestError, api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath } from '@/lib/catalog';
import { usePublicScoreboard } from './usePublicScoreboard';

type BoutCard = ApiSchemas['BoutCardDto'];
export type BoutSection = 'matches' | 'schedule' | 'recordings' | 'results';

export function useBoutSection(eventId: string, section: BoutSection, { mat, weight, live, limit }: {
  mat: string; weight?: string; live: boolean; limit?: number;
}) {
  return useInfiniteQuery({
    queryKey: ['public-bouts', eventId, 'catalog', section, mat, weight, limit],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ section });
      if (limit) query.set('limit', String(limit));
      if (pageParam) query.set('cursor', pageParam);
      if (mat) query.set('venueNumber', mat);
      if (weight) query.set('weightClass', weight);
      return api.get<ApiSchemas['BoutFeedPageDto']>(`/v1/public${eventPath(eventId)}/bouts?${query}`, { signal });
    },
    initialPageParam: null as string | null, getNextPageParam: page => page.nextCursor,
    refetchInterval: live ? 15_000 : false, retry: retryRateLimitedRead,
  });
}

export async function loadBoutCard(eventId: string, id: string, signal: AbortSignal) {
  const url = `/v1/public/events/${encodeURIComponent(eventId)}/bouts?boutId=${encodeURIComponent(id)}&limit=1`;
  const { items: [card] } = await api.get<ApiSchemas['BoutFeedPageDto']>(url, { signal });
  return card?.id === id ? card : null;
}

function currentAthlete(athlete: BoutCard['redAthlete'], id: string | null | undefined, lastName: string | null) {
  if (id === undefined || id === athlete?.id) return athlete;
  // Пока грузится карточка замены, табло уже знает её фамилию и ссылку на профиль.
  return id && lastName ? { id, lastName, firstName: '', school: null, birthYear: null, photoUrl: null } : null;
}

export function useBoutCards(
  eventId: string, rows: readonly BoutCard[], venueNumber?: string, refreshFeed?: () => void,
  video = true,
): BoutCard[] {
  const { bouts: latest } = usePublicScoreboard(eventId);
  return useUpdatedCards(eventId, rows, latest, venueNumber, refreshFeed, video);
}

export function useUpdatedCards(
  eventId: string, rows: readonly BoutCard[], latest: Map<string, ApiSchemas['PublicScoreboardBoutDto']>,
  venueNumber?: string, refreshFeed?: () => void, video = true,
) {
  const cards = new Map<string, BoutCard>();
  for (const row of rows) {
    const card = cards.get(row.id);
    if (!card || row.revision >= card.revision) cards.set(row.id, row);
  }

  // У схватки без расписания ещё нет карточки. Сервер применит фильтры и вернёт
  // свежий курсор. Смена счёта или подписей на том же ковре не требует запроса.
  const missingLive = Array.from(latest.values())
    .filter(bout => bout.status === 'live' && !cards.has(bout.id)
      && (!venueNumber || bout.venueNumber === Number(venueNumber)))
    .map(bout => bout.id).sort().join(',');
  useEffect(() => {
    if (missingLive) refreshFeed?.();
  }, [missingLive, refreshFeed]);

  const changed: BoutCard[] = [];
  cards.forEach((card, id) => {
    const update = latest.get(id);
    if (!update || update.revision <= card.revision) return;
    const {
      revision, status, startedAt, endedAt, redScore, blueScore, recentActions,
      venueId, venueNumber, redWarnings, blueWarnings, leader, winner, victoryMethod,
    } = update;
    const sameWindow = card.startedAt === startedAt && card.endedAt === endedAt;
    const redAthlete = currentAthlete(card.redAthlete, update.redAthleteId, update.redLastName);
    const blueAthlete = currentAthlete(card.blueAthlete, update.blueAthleteId, update.blueLastName);
    const next = {
      ...card, redAthlete, blueAthlete, revision, status, startedAt, endedAt, redScore, blueScore, recentActions,
      redLabel: redAthlete ? null : update.redLastName,
      blueLabel: blueAthlete ? null : update.blueLastName,
      venueId: venueId ?? card.venueId, venueNumber, redWarnings, blueWarnings, leader, winner, victoryMethod,
      recording: sameWindow ? card.recording : null,
    };
    cards.set(id, next);
    if (video && ((redAthlete && redAthlete !== card.redAthlete) || (blueAthlete && blueAthlete !== card.blueAthlete))) {
      changed.push(next);
    }
  });

  // Счёт меняется чаще состава. Дозагружаем фотографии только для сменившихся пар.
  const replacements = useQueries({
    queries: changed.map(({ id, redAthlete, blueAthlete }) => ({
      queryKey: ['bout-athletes', eventId, id, redAthlete?.id, blueAthlete?.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => loadBoutCard(eventId, id, signal),
      staleTime: Infinity, gcTime: 0, retry: 1,
    })),
  });
  changed.forEach((card, index) => {
    const fresh = replacements[index].data;
    if (!fresh || fresh.redAthlete?.id !== card.redAthlete?.id || fresh.blueAthlete?.id !== card.blueAthlete?.id) return;
    cards.set(card.id, { ...card, redAthlete: fresh.redAthlete, blueAthlete: fresh.blueAthlete });
  });

  const media = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public/events/${encodeURIComponent(eventId)}`),
    enabled: video && Array.from(cards.values()).some(({ status }) => status === 'live'),
    // Изменение привязки ковра и публикация HLS не отправляют событие табло.
    refetchInterval: 3_000,
    retry: false,
  });
  const venues = new Map(media.data?.venues.map((venue) => [venue.id, venue]));
  const unavailable = media.error instanceof ApiRequestError && media.error.status === 404;

  return Array.from(cards.values(), (card) => {
    const venue = venues.get(card.venueId);
    if (card.status !== 'live' || unavailable || (video && media.data && venue?.liveBout?.id !== card.id)) {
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
      const card = await loadBoutCard(eventId, pending.id, signal);
      return card?.status === 'finished'
        && card.startedAt === pending.startedAt && card.endedAt === pending.endedAt
        ? card.recording : null;
    },
    retry: false,
    staleTime: (query) => query.state.data ? Infinity : interval || 0,
    refetchInterval: (query) => query.state.data ? false : recordingInterval(pending?.endedAt),
  });
  return pending && data ? { ...pending, recording: data } : bout;
}
