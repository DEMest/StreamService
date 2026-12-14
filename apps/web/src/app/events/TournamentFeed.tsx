'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Trophy } from '@phosphor-icons/react';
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

type EventPage = ApiSchemas['EventFeedPageDto'];

function useEventPages(query: EventQuery, enabled: boolean, fetchedAt: number, initialPage?: EventPage) {
  const params = eventQuery(query);
  return useInfiniteQuery({
    queryKey: ['public-event-feed', params],
    queryFn: ({ pageParam }) => {
      const search = pageParam ? `${params}&cursor=${encodeURIComponent(pageParam)}` : params;
      return api.get<ApiSchemas['EventFeedPageDto']>(`/v1/public/events?${search}`);
    },
    enabled,
    initialData: initialPage ? { pages: [initialPage], pageParams: [null] } : undefined,
    initialDataUpdatedAt: fetchedAt,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 15_000,
  });
}

export function TournamentFeed({ initialLive, initialUpcoming, fetchedAt }: {
  initialLive?: EventPage;
  initialUpcoming?: EventPage;
  fetchedAt: number;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [appliedSearch, setAppliedSearch] = useState('');
  const [restoreId, setRestoreId] = useState<string | null>();
  const scroller = useRef<HTMLDivElement>(null);
  const posterIndex = useRef(0);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(settingsKey);
      if (stored) {
        const saved = JSON.parse(stored) as FeedSettings;
        setAppliedSearch(saved.q.trim());
        setSettings(saved);
      }
      setRestoreId(sessionStorage.getItem(selectedEventKey));
    } catch {
      setRestoreId(null);
    }
  }, []);

  const { mode, q, filters } = settings;
  const searchTerm = q.trim();
  const waitingForSearch = searchTerm !== appliedSearch;

  useEffect(() => {
    if (!waitingForSearch) return;
    const timer = window.setTimeout(() => setAppliedSearch(searchTerm), 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm, waitingForSearch]);

  function updateSettings(update: Partial<FeedSettings>) {
    const next = { ...settings, ...update };
    setRestoreId(null);
    setSettings(next);
    saveFeed(next, null);
    if (update.q === undefined) setAppliedSearch(next.q.trim());
    posterIndex.current = 0;
    scroller.current?.scrollTo(0, 0);
  }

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
  const birthYear = filters.birthYear ? Number(filters.birthYear) : undefined;
  const query = { ...filters, birthYear, q: appliedSearch || undefined };
  const ready = restoreId !== undefined;
  const canLoad = ready && !checkingStatus && !waitingForSearch;
  const hasCriteria = Boolean(searchTerm || Object.keys(filters).length);
  const useInitialPages = activeMode === 'live' && !hasCriteria;
  const events = useEventPages({ ...query, mode: activeMode }, canLoad, fetchedAt, useInitialPages ? initialLive : undefined);
  const showUpcoming = activeMode === 'live' && events.isSuccess && !events.data.pages[0].items.length;
  const upcoming = useEventPages(
    { ...query, mode: 'upcoming' }, canLoad && showUpcoming, fetchedAt, useInitialPages ? initialUpcoming : undefined,
  );
  const feed = showUpcoming ? upcoming : events;
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  const cards = Array.from(new Map(
    data?.pages.flatMap(({ items }) => items.map((event) => [event.id, event] as const)),
  ).values());
  const restoreIndex = restoreId ? cards.findIndex((event) => event.id === restoreId) : -1;
  const lookingForCard = Boolean(restoreId && restoreIndex < 0);
  const lastId = cards.at(-1)?.id;

  useLayoutEffect(() => {
    if (!restoreId || !data || isFetching || !canLoad) return;
    let next = settings;
    if (restoreIndex >= 0) {
      const feedElement = scroller.current;
      // Якорь #contact скрывает ленту. Сохраняем номер даже при нулевой высоте.
      posterIndex.current = restoreIndex;
      if (feedElement) feedElement.scrollTop = restoreIndex * feedElement.clientHeight;
      if (settings.mode !== activeMode) {
        next = { ...settings, mode: activeMode };
        setSettings(next);
      }
    } else if (hasNextPage) {
      return;
    }
    saveFeed(next, null);
    setRestoreId(null);
  }, [activeMode, canLoad, data, hasNextPage, isFetching, restoreId, restoreIndex, settings]);

  useEffect(() => {
    if (!canLoad || !hasNextPage || isFetching || isFetchNextPageError) return;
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
  }, [canLoad, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, lastId, lookingForCard]);

  const busy = checkingStatus || waitingForSearch || feed.isPending ||
    (Boolean(restoreId) && isFetching) || (hasNextPage && lookingForCard && !feed.isError);
  const showError = feed.isError && (!lastId || lookingForCard);
  const showCards = Boolean(lastId) && !busy && !showError;

  // WebKit при повороте может привязаться к другой афише и прислать scroll
  // раньше ResizeObserver. Запоминаем позицию только при прежней высоте.
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || !showCards) return;
    let height = root.clientHeight;
    const rememberCard = () => {
      if (height && root.clientHeight === height) posterIndex.current = Math.round(root.scrollTop / height);
    };
    rememberCard();
    const observer = new ResizeObserver(() => {
      if (root.clientHeight === height) return;
      height = root.clientHeight;
      if (height) root.scrollTop = posterIndex.current * height;
    });
    observer.observe(root);
    root.addEventListener('scroll', rememberCard);
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', rememberCard);
    };
  }, [showCards]);

  const emptyMessage = hasCriteria ? 'Турниры не найдены'
    : activeMode === 'archive' ? 'В архиве пока нет турниров' : 'Сейчас эфиров нет';
  const boutFilters = new URLSearchParams();
  if (filters.weightClass) boutFilters.set('weightClass', filters.weightClass);
  if (filters.birthYear) boutFilters.set('birthYear', filters.birthYear);
  if (filters.lastName) boutFilters.set('q', filters.lastName);
  const boutQuery = boutFilters.size ? `?${boutFilters}` : '';

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 flex-col
      md:gap-4 md:px-6 md:py-6">
      <TournamentControls
        ready={ready}
        mode={activeMode}
        search={q}
        filters={filters}
        onMode={(next) => { if (next !== activeMode) updateSettings({ mode: next }); }}
        onSearch={(next) => updateSettings({ q: next })}
        onFilters={(next) => updateSettings({ filters: next })}
      />
      {showUpcoming && showCards && (
        <div className="shrink-0 border-b border-white/10 px-4 py-2 sm:px-6" role="status">
          <p className="text-sm font-semibold text-white">Сейчас эфиров нет</p>
          <p className="text-xs text-zinc-300">Ближайшие предстоящие турниры</p>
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

      <div className="relative min-h-0 flex-1 overflow-hidden md:rounded-2xl md:border md:border-white/10 md:bg-surface-elevated">
        <div
          ref={scroller}
          tabIndex={showCards ? 0 : undefined}
          role="region"
          aria-label="Лента турниров"
          aria-busy={feed.isFetchingNextPage}
          className={`relative h-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain
            max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden ${showCards ? '' : 'invisible'}`}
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
          <div className="absolute inset-0 flex flex-col items-center overflow-y-auto p-5 text-center sm:p-8">
            <div className="my-auto grid max-w-lg justify-items-center gap-3">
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
                <>
                  <Trophy aria-hidden="true" size={36} className="mb-1 text-brand" />
                  <p role="status" className="text-xl font-semibold tracking-tight text-white sm:text-3xl">{emptyMessage}</p>
                  {showUpcoming && !hasCriteria && <p className="text-sm text-zinc-400">Предстоящих турниров нет</p>}
                  <button
                    type="button"
                    className="mt-1 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white hover:bg-white/10"
                    onClick={() => updateSettings(hasCriteria ? { q: '', filters: {} } : { mode: activeMode === 'live' ? 'archive' : 'live' })}
                  >
                    {hasCriteria ? 'Сбросить поиск и фильтры' : activeMode === 'live' ? 'Открыть архив' : 'Перейти к эфирам'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
