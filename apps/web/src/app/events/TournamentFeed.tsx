'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { TournamentPoster } from './TournamentPoster';

type FeedMode = 'live' | 'archive';
type EventCard = ApiSchemas['EventFeedCardDto'];

const eventsUrl = '/v1/public/events';
const selectedEventKey = 'tournament-feed:selected-event';
const modes = [
  { id: 'live', label: 'В эфире' },
  { id: 'archive', label: 'Архив' },
] as const;

function eventMode(event: EventCard, now: Date, localDates: Map<string, string>): FeedMode {
  const status = 'status' in event ? event.status : undefined;
  if (status === 'finished') return 'archive';
  if (status === 'waiting' || status === 'live' || event.isLive) return 'live';
  const timeZone = event.timeZone ?? 'UTC';
  let today = localDates.get(timeZone);
  if (!today) {
    try {
      today = now.toLocaleDateString('sv-SE', { timeZone });
    } catch {
      today = now.toISOString().slice(0, 10);
    }
    localDates.set(timeZone, today);
  }
  // Версии API до #141 отдают только даты афиши и isLive.
  return event.endsOn < today ? 'archive' : 'live';
}

export function TournamentFeed() {
  const [mode, setMode] = useState<FeedMode>('live');
  const [restoreId, setRestoreId] = useState<string | null>();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setRestoreId(sessionStorage.getItem(selectedEventKey));
    } catch {
      setRestoreId(null);
    }
  }, []);

  const feed = useInfiniteQuery({
    queryKey: ['public-event-feed'],
    queryFn: ({ pageParam }) => api.get<ApiSchemas['EventFeedPageDto']>(
      pageParam ? `${eventsUrl}?cursor=${encodeURIComponent(pageParam)}` : eventsUrl,
    ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 15_000,
    refetchOnMount: 'always',
  });
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  const items = new Map(
    feed.data?.pages.flatMap(({ items }) => items.map((event) => [event.id, event] as const)),
  );
  const now = new Date();
  const localDates = new Map<string, string>();
  const selected = restoreId ? items.get(restoreId) : undefined;
  const activeMode = selected ? eventMode(selected, now, localDates) : mode;
  const cards = Array.from(items.values()).filter((event) => eventMode(event, now, localDates) === activeMode);
  const restoreIndex = selected ? cards.findIndex((event) => event.id === selected.id) : -1;
  const lookingForCard = Boolean(restoreId && !selected);
  const lastId = cards.at(-1)?.id;

  useLayoutEffect(() => {
    if (!restoreId || !feed.data || isFetching) return;
    if (restoreIndex >= 0) {
      const feedElement = scroller.current;
      const card = feedElement?.children[restoreIndex];
      if (feedElement && card instanceof HTMLElement) {
        feedElement.scrollTop = card.offsetTop;
      }
    } else if (hasNextPage) {
      return;
    }
    setMode(activeMode);
    setRestoreId(null);
  }, [activeMode, feed.data, hasNextPage, isFetching, restoreId, restoreIndex]);

  useEffect(() => {
    if (!hasNextPage || isFetching || isFetchNextPageError || restoreId === undefined) return;
    if (lookingForCard || !lastId) {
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
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, lastId, lookingForCard, restoreId]);

  function changeMode(next: FeedMode) {
    if (next === activeMode) return;
    setRestoreId(null);
    setMode(next);
    scroller.current?.scrollTo(0, 0);
  }

  const busy = restoreId === undefined || feed.isPending || Boolean(restoreId && isFetching) ||
    (hasNextPage && (lookingForCard || !lastId) && !feed.isError);
  const showError = feed.isError && (!lastId || lookingForCard);
  const showCards = Boolean(lastId) && !busy && !showError;

  return (
    <main className="mx-auto flex h-dvh max-w-[760px] flex-col bg-surface-primary">
      <header className="relative z-10 shrink-0 border-b border-white/10 bg-surface-elevated pt-[env(safe-area-inset-top)]">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:px-6">
          <h1 className="text-lg font-bold tracking-tight text-white">Турниры</h1>
          <div role="group" aria-label="Режим ленты" className="flex gap-1 rounded-xl bg-surface-primary p-1">
            {modes.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={activeMode === id}
                onClick={() => changeMode(id)}
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-zinc-300 hover:text-white
                  aria-pressed:bg-zinc-100 aria-pressed:text-zinc-950"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {isFetchNextPageError && showCards && (
          <button
            type="button"
            onClick={() => void fetchNextPage()}
            className="w-full border-t border-white/10 px-4 py-2 text-sm text-orange-100 underline"
          >
            Не удалось загрузить ещё турниры. Повторить
          </button>
        )}
      </header>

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
              onOpen={() => {
                try {
                  sessionStorage.setItem(selectedEventKey, event.id);
                } catch {
                  // Переход доступен и в браузере с заблокированным хранилищем.
                }
              }}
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
              <p className="text-zinc-300">
                {mode === 'live' ? 'Сейчас эфиров нет' : 'В архиве пока нет турниров'}
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
