'use client';

import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { CaretLeft } from '@phosphor-icons/react';
import Link from 'next/link';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { BoutCard } from './BoutCard';

export function BoutFeed({ eventId }: { eventId: string }) {
  const id = encodeURIComponent(eventId);
  const eventUrl = `/v1/public/events/${id}`;
  const client = useQueryClient();
  const feedKey = ['public-bouts', eventId];
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(eventUrl),
    retry: false,
  });
  const feed = useInfiniteQuery({
    queryKey: feedKey,
    queryFn: ({ pageParam }) => api.get<ApiSchemas['BoutFeedPageDto']>(
      `${eventUrl}/bouts${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
    ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    retry: false,
  });
  const viewport = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string>();
  const [sound, setSound] = useState(false);

  const seen = new Set<string>();
  const bouts = feed.data?.pages.flatMap(({ items }) => items).filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }) ?? [];
  const activeIndex = Math.max(0, bouts.findIndex((bout) => bout.id === activeId));
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  useEffect(() => {
    const root = viewport.current;
    if (!root || !data) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) setActiveId((entry.target as HTMLElement).dataset.boutId);
      }
    }, { root, threshold: 0.6 });
    root.querySelectorAll('[data-bout-id]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [data]);

  useEffect(() => {
    if (hasNextPage && !isFetching && !isFetchNextPageError && activeIndex >= bouts.length - 2) {
      void fetchNextPage();
    }
  }, [activeIndex, bouts.length, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError]);

  const missing = [event.error, feed.error].some((error) => error instanceof ApiRequestError && error.status === 404);
  const cursorExpired = feed.error instanceof ApiRequestError && feed.error.code === 'BOUT_FEED_CHANGED';
  const hasBouts = !missing && bouts.length > 0;

  function retry() {
    if (cursorExpired) {
      setActiveId(undefined);
      viewport.current?.scrollTo(0, 0);
      void client.resetQueries({ queryKey: feedKey, exact: true });
    } else if (isFetchNextPageError) {
      void fetchNextPage();
    } else {
      if (event.isError) void event.refetch();
      if (feed.isError) void feed.refetch();
    }
  }

  return (
    <main className="flex h-[100dvh] flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <header className="border-b border-white/10 bg-zinc-950 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex min-h-14 max-w-3xl items-center gap-2 px-3">
          <Link
            href="/events"
            onClick={() => {
              if (missing || !event.data) return;
              try {
                sessionStorage.setItem('tournament-feed:selected-event', eventId);
              } catch {
                // Возврат работает и без хранилища, но позиция не восстановится.
              }
            }}
            aria-label="Назад к турнирам"
            className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-zinc-800"
          >
            <CaretLeft size={22} />
          </Link>
          <h1 className="truncate font-semibold sm:text-lg">{!missing && event.data?.title || 'Схватки турнира'}</h1>
        </div>
      </header>

      {missing ? (
        <p className="m-auto p-4 text-zinc-300" role="status">Турнир недоступен.</p>
      ) : (
        <>
          {!hasBouts && (feed.isPending || feed.isSuccess) && (
            <p className="m-auto p-4 text-zinc-300" role="status">
              {feed.isPending ? 'Загружаем схватки…' : 'В расписании пока нет схваток.'}
            </p>
          )}
          {(feed.isError || event.isError) && (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-2 text-sm text-zinc-300" role="status">
              {cursorExpired ? 'Расписание изменилось.' : 'Не удалось загрузить данные турнира.'}
              <button type="button" className="rounded-md bg-zinc-800 px-3 py-2 text-white" onClick={retry}>
                {cursorExpired ? 'Обновить ленту' : 'Повторить'}
              </button>
            </div>
          )}
          <div
            ref={viewport}
            className={`min-h-0 ${hasBouts ? 'flex-1' : ''} snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none]`}
            tabIndex={hasBouts ? 0 : undefined}
            role="region"
            aria-label="Лента схваток"
          >
            {bouts.map((bout, index) => (
              <article
                key={bout.id}
                data-bout-id={bout.id}
                aria-current={index === activeIndex ? true : undefined}
                className="flex h-full snap-start snap-always flex-col items-center overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3"
              >
                <div className="my-auto flex w-full max-w-3xl justify-center">
                  <BoutCard
                    bout={bout}
                    active={index === activeIndex}
                    warm={index === activeIndex + 1}
                    sound={sound}
                    onSound={setSound}
                    onAccessChanged={() => void feed.refetch()}
                  />
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
