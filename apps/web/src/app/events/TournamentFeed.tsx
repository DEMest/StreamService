'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import type { operations } from '@/lib/api-schema';
import { TournamentControls, type FeedMode, type Filters } from './TournamentControls';
import { TournamentPoster } from './TournamentPoster';

type EventQuery = NonNullable<operations['eventFeedListEvents']['parameters']['query']>;

interface FeedSettings {
  mode: FeedMode;
  q: string;
  filters: Filters;
}

const settingsKey = 'tournament-feed:settings';
const selectedEventKey = 'tournament-feed:selected-event';
const initialSettings: FeedSettings = { mode: 'live', q: '', filters: {} };

function saveFeed(settings: FeedSettings, selectedId: string | null) {
  try {
    sessionStorage.setItem(settingsKey, JSON.stringify(settings));
    if (selectedId) sessionStorage.setItem(selectedEventKey, selectedId);
    else sessionStorage.removeItem(selectedEventKey);
  } catch {
    // Лента работает и в браузере с заблокированным хранилищем.
  }
}

function eventQuery(query: EventQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

function useEventPages(query: EventQuery, enabled: boolean) {
  const params = eventQuery(query);
  return useInfiniteQuery({
    queryKey: ['public-event-feed', params],
    queryFn: ({ pageParam }) => {
      const search = pageParam ? `${params}&cursor=${encodeURIComponent(pageParam)}` : params;
      return api.get<ApiSchemas['EventFeedPageDto']>(`/v1/public/events?${search}`);
    },
    enabled,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 15_000,
    refetchOnMount: 'always',
  });
}

export function TournamentFeed() {
  const [settings, setSettings] = useState(initialSettings);
  const [search, setSearch] = useState('');
  const [restoreId, setRestoreId] = useState<string | null>();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(settingsKey);
      if (stored) {
        const saved = JSON.parse(stored) as FeedSettings;
        setSettings(saved);
        setSearch(saved.q);
      }
      setRestoreId(sessionStorage.getItem(selectedEventKey));
    } catch {
      setRestoreId(null);
    }
  }, []);

  useEffect(() => {
    if (search.trim() === settings.q) return;
    const timer = window.setTimeout(() => {
      setRestoreId(null);
      setSettings((current) => ({ ...current, q: search.trim() }));
      scroller.current?.scrollTo(0, 0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, settings.q]);

  useEffect(() => {
    if (restoreId === null) saveFeed(settings, null);
  }, [settings, restoreId]);

  function updateSettings(update: Partial<FeedSettings>) {
    setRestoreId(null);
    setSettings((current) => ({ ...current, ...update }));
    scroller.current?.scrollTo(0, 0);
  }

  const { mode, q, filters } = settings;
  const selectedEvent = useQuery({
    queryKey: ['public-event', restoreId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public/events/${encodeURIComponent(restoreId!)}`),
    enabled: Boolean(restoreId),
    refetchOnMount: 'always',
    retry: false,
  });
  const checkingStatus = Boolean(restoreId && selectedEvent.isFetching);
  const selectedStatus = restoreId ? selectedEvent.data?.status : undefined;
  const activeMode = selectedStatus ? selectedStatus === 'finished' ? 'archive' : 'live' : mode;
  const query = { ...filters, birthYear: filters.birthYear ? Number(filters.birthYear) : undefined, q: q || undefined };
  const events = useEventPages({ ...query, mode: activeMode }, restoreId !== undefined && !checkingStatus);
  const showUpcoming = activeMode === 'live' && events.isSuccess && !events.data.pages[0].items.length;
  const upcoming = useEventPages({ ...query, mode: 'upcoming' }, showUpcoming && !checkingStatus);
  const feed = showUpcoming ? upcoming : events;
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  const cards = Array.from(new Map(
    data?.pages.flatMap(({ items }) => items.map((event) => [event.id, event] as const)),
  ).values());
  const restoreIndex = restoreId ? cards.findIndex((event) => event.id === restoreId) : -1;
  const lookingForCard = Boolean(restoreId && restoreIndex < 0);
  const lastId = cards.at(-1)?.id;

  useLayoutEffect(() => {
    if (!restoreId || !data || isFetching || checkingStatus) return;
    if (restoreIndex >= 0) {
      const feedElement = scroller.current;
      const card = feedElement?.children[restoreIndex];
      if (feedElement && card instanceof HTMLElement) {
        feedElement.scrollTop = card.offsetTop;
      }
      if (mode !== activeMode) setSettings((current) => ({ ...current, mode: activeMode }));
    } else if (hasNextPage) {
      return;
    }
    setRestoreId(null);
  }, [activeMode, checkingStatus, data, hasNextPage, isFetching, mode, restoreId, restoreIndex]);

  useEffect(() => {
    if (!hasNextPage || isFetching || isFetchNextPageError || restoreId === undefined || checkingStatus) return;
    if (lookingForCard) {
      void fetchNextPage();
      return;
    }
    const root = scroller.current;
    const lastCard = root?.lastElementChild;
    if (!root || !lastCard) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage();
    }, { root, threshold: 0.5 });
    observer.observe(lastCard);
    return () => observer.disconnect();
  }, [checkingStatus, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, lastId, lookingForCard, restoreId]);

  const busy = restoreId === undefined || checkingStatus || feed.isPending ||
    (Boolean(restoreId) && isFetching) || (hasNextPage && lookingForCard && !feed.isError);
  const showError = feed.isError && (!lastId || lookingForCard);
  const showCards = Boolean(lastId) && !busy && !showError;
  let emptyMessage = 'В архиве пока нет турниров';
  if (showUpcoming) emptyMessage = 'Предстоящих турниров нет';
  if (q || Object.keys(filters).length > 0) emptyMessage = 'Турниры не найдены';
  const boutFilters = new URLSearchParams();
  if (filters.weightClass) boutFilters.set('weightClass', filters.weightClass);
  if (filters.birthYear) boutFilters.set('birthYear', filters.birthYear);
  if (filters.lastName) boutFilters.set('q', filters.lastName);
  const boutQuery = boutFilters.size ? `?${boutFilters}` : '';

  return (
    <main className="mx-auto flex h-dvh max-w-[760px] flex-col bg-surface-primary">
      <TournamentControls
        mode={activeMode}
        search={search}
        filters={filters}
        onMode={(next) => { if (next !== activeMode) updateSettings({ mode: next }); }}
        onSearch={setSearch}
        onFilters={(next) => updateSettings({ filters: next })}
      />
      {showUpcoming && (
        <div className="shrink-0 border-b border-white/10 px-4 py-2 sm:px-6" role="status">
          <p className="text-sm font-semibold text-white">Сейчас эфиров нет</p>
          {showCards && <p className="text-xs text-zinc-300">Ближайшие предстоящие турниры</p>}
        </div>
      )}
      {isFetchNextPageError && showCards && (
        <button
          type="button"
          onClick={() => void fetchNextPage()}
          className="shrink-0 border-b border-white/10 px-4 py-2 text-sm text-orange-100 underline"
        >
          Не удалось загрузить ещё турниры. Повторить
        </button>
      )}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          tabIndex={showCards ? 0 : undefined}
          role="region"
          aria-label="Лента турниров"
          aria-busy={feed.isFetchingNextPage}
          className={`relative h-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain
            [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${showCards ? '' : 'invisible'}`}
        >
          {cards.map((event) => (
            <TournamentPoster
              key={event.id}
              event={event}
              href={`/events/${encodeURIComponent(event.id)}${boutQuery}`}
              onOpen={() => saveFeed(settings, event.id)}
            />
          ))}
        </div>

        {!showCards && (
          <div className="absolute inset-0 grid place-content-center gap-3 p-6 text-center">
            {busy ? (
              <p role="status" className="text-zinc-400">Загружаем турниры…</p>
            ) : showError ? (
              <>
                <p role="alert" className="text-zinc-300">Не удалось загрузить турниры</p>
                <button
                  type="button"
                  onClick={() => void (isFetchNextPageError ? fetchNextPage() : feed.refetch())}
                  className="mx-auto rounded-lg bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-950"
                >
                  Повторить
                </button>
              </>
            ) : (
              <p className="text-zinc-300">{emptyMessage}</p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
