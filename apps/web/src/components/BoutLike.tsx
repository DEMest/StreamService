'use client';

import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Heart } from '@phosphor-icons/react';
import { useEngagementMutation } from '@/hooks/useEngagementMutation';
import type { ApiSchemas } from '@/lib/api';
import { EngagementError } from './TournamentSubscription';

export function BoutLike({ eventId, bout, active }: {
  eventId: string;
  bout: Pick<ApiSchemas['BoutCardDto'], 'id' | 'liked' | 'likeCount'>;
  active: boolean;
}) {
  const client = useQueryClient();
  const url = `/v1/public/events/${encodeURIComponent(eventId)}/bouts/${encodeURIComponent(bout.id)}/like`;
  const queryKey = ['public-bouts', eventId];
  const mutation = useEngagementMutation<ApiSchemas['BoutLikeDto']>(
    url, bout.liked, [queryKey], result => {
      // Та же схватка может быть в нескольких фильтрах. Счётчик берём у сервера, не прибавляем локально.
      client.setQueriesData<InfiniteData<ApiSchemas['BoutFeedPageDto']>>({ queryKey }, data =>
        data && {
          ...data,
          pages: data.pages.map(page => ({
            ...page, items: page.items.map(card => card.id === bout.id ? { ...card, ...result } : card),
          })),
        });
    },
  );
  const label = bout.liked ? 'Убрать лайк' : 'Поставить лайк';
  return (
    <>
      <button type="button" aria-label={label} aria-pressed={bout.liked} title={label}
        disabled={!active || mutation.isPending} onClick={mutation.submit}
        className="flex size-11 shrink-0 flex-col items-center justify-center rounded-full bg-zinc-800 text-white
          hover:enabled:bg-zinc-700 aria-pressed:text-rose-400 disabled:opacity-50">
        <Heart size={20} weight={bout.liked ? 'fill' : 'regular'} aria-hidden />
        <span className="text-[11px] leading-none tabular-nums">{bout.likeCount}</span>
      </button>
      {mutation.error && <EngagementError error={mutation.error} close={mutation.reset} />}
    </>
  );
}
