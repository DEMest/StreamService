import { useInfiniteQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import type { operations } from '@/lib/api-schema';

type EventQuery = NonNullable<operations['eventFeedListEvents']['parameters']['query']>;

function eventQuery(query: EventQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

export type EventPage = ApiSchemas['EventFeedPageDto'];

export function eventCards(data?: { pages: EventPage[] }) {
  return Array.from(new Map(
    data?.pages.flatMap(page => page.items.map(event => [event.id, event] as const)),
  ).values());
}

export function useEventPages(query: EventQuery, enabled = true, fetchedAt?: number, initialPage?: EventPage) {
  const params = eventQuery(query);
  return useInfiniteQuery({
    queryKey: ['public-event-feed', params],
    queryFn: ({ pageParam, signal }) => {
      const search = pageParam ? `${params}&cursor=${encodeURIComponent(pageParam)}` : params;
      return api.get<EventPage>(`/v1/public/events?${search}`, query.catalog ? { signal } : undefined);
    },
    enabled,
    refetchInterval: query.catalog ? 60_000 : false,
    initialData: initialPage ? { pages: [initialPage], pageParams: [null] } : undefined,
    initialDataUpdatedAt: fetchedAt,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 15_000,
  });
}
