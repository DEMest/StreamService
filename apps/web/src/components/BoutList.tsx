'use client';

import { useLayoutEffect, useRef } from 'react';
import type { ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';

type Bout = ApiSchemas['BoutCardDto'];

interface BoutListProps {
  bouts: Bout[];
  venueNames: Map<string, string | null>;
  currentId?: string;
  hideScoreFor?: string;
  onOpen: (id: string) => void;
  onLoadMore?: () => void;
  loadingMore: boolean;
}

export function BoutList({ bouts, venueNames, currentId, hideScoreFor, onOpen, onLoadMore, loadingMore }: BoutListProps) {
  const list = useRef<HTMLElement>(null);
  const selected = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!list.current || !currentId) return;
    const reveal = () => selected.current?.scrollIntoView({ block: 'nearest' });
    reveal();
    // При появлении записи табло над списком занимает часть его высоты.
    const observer = new ResizeObserver(reveal);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [currentId]);

  return (
    <section ref={list} aria-label={currentId ? 'Список схваток' : 'Результаты поиска схваток'}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 scrollbar-thin">
      <ul className="mx-auto max-w-3xl divide-y divide-white/10">
        {bouts.map((bout) => {
          const current = currentId === bout.id;
          const status = BOUT_STATUS_LABELS[bout.status];
          const { red, blue } = boutLastNames(bout);
          return (
            <li key={bout.id}>
              <button
                type="button"
                ref={current ? selected : undefined}
                aria-current={current ? 'true' : undefined}
                onClick={() => onOpen(bout.id)}
                className="w-full rounded-lg px-3 py-3 text-left hover:bg-zinc-800 focus-visible:outline-white
                  aria-[current=true]:bg-zinc-800 aria-[current=true]:ring-1 aria-[current=true]:ring-inset
                  aria-[current=true]:ring-white/30"
              >
                <span className="flex items-center justify-between gap-2 font-medium">
                  <span className="min-w-0 break-words">
                    {red || 'Красный'} — {blue || 'Синий'}
                  </span>
                  {currentId && bout.status !== 'waiting' && hideScoreFor !== bout.id && (
                    <span className="shrink-0 font-bold tabular-nums">
                      {bout.victoryMethod === 'walkover' ? boutScoreText(bout) : <>
                        <span className="text-rose-200">{bout.redScore}</span>
                        <span className="px-1 text-zinc-500">:</span>
                        <span className="text-sky-200">{bout.blueScore}</span>
                      </>}
                    </span>
                  )}
                </span>
                <span className="mt-1 block break-words text-xs text-zinc-400">
                  {[venueNames.get(bout.venueId) || `Ковёр ${bout.venueNumber}`, bout.weightClass].filter(Boolean).join(' · ')} ·{' '}
                  <span className={bout.status === 'live' ? 'font-bold text-emerald-400' : ''}>{status}</span>
                </span>
                {currentId && bout.status === 'finished' && <BoutResult bout={bout} className="mt-1" />}
              </button>
            </li>
          );
        })}
      </ul>
      {onLoadMore && (
        <button type="button" disabled={loadingMore} onClick={onLoadMore}
          className="mx-auto my-2 block rounded-lg bg-zinc-800 px-4 py-2 text-sm disabled:opacity-50">
          {loadingMore ? 'Загружаем…' : 'Ещё схватки'}
        </button>
      )}
    </section>
  );
}
