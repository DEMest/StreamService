'use client';

import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Bell } from '@phosphor-icons/react';
import { useEngagementMutation } from '@/hooks/useEngagementMutation';
import { useEffect, useRef } from 'react';
import { ApiRequestError, type ApiSchemas } from '@/lib/api';

export function EngagementError({ error, close }: { error: Error; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const accountRequired = error instanceof ApiRequestError && (error.status === 401 || error.status === 403);
  const consent = error instanceof ApiRequestError && error.code === 'CONSENT_REQUIRED';
  return (
    <dialog ref={dialog} onClose={close} aria-label="Действие с аккаунтом"
      className="viewer-engagement w-[min(22rem,90vw)] space-y-4 rounded-2xl bg-surface-elevated p-5 text-center text-base text-white backdrop:bg-black/70">
      <p role="alert">{accountRequired
        ? consent ? 'Подтвердите согласие в профиле.' : 'Чтобы ставить лайки и подписываться на турниры, войдите в личный аккаунт.'
        : 'Не удалось сохранить. Попробуйте ещё раз.'}</p>
      {accountRequired && (
        <a href="/profile" className="block rounded-xl bg-[#f7d155] px-4 py-3 font-semibold text-zinc-950">
          {consent ? 'Открыть профиль' : 'Войти'}
        </a>
      )}
      <button type="button" className="min-h-11 w-full rounded-xl bg-white/10" onClick={close}>Закрыть</button>
    </dialog>
  );
}

export function TournamentSubscription({ eventId, subscribed, compact = false }: {
  eventId: string;
  subscribed: boolean;
  compact?: boolean;
}) {
  const client = useQueryClient();
  const url = `/v1/public/events/${encodeURIComponent(eventId)}/subscription`;
  const detailKeys = [['public-event', eventId]];
  // Старая ссылка федерации хранится под внешним ключом даже после
  // подтверждения связи. Для подписки важен локальный ID в ответе API.
  for (const [key, event] of client.getQueriesData<ApiSchemas['EventDetailDto']>({ queryKey: ['public-event'] })) {
    const id = key[1];
    if (typeof id === 'string' && id !== eventId && event?.id === eventId) detailKeys.push(['public-event', id]);
  }
  const lists = [['public-event-feed'], ['event-subscriptions'], ['public-live-streams']];
  const mutation = useEngagementMutation<ApiSchemas['TournamentSubscriptionDto']>(
    url, subscribed, [...detailKeys, ...lists], async result => {
      for (const queryKey of detailKeys) {
        client.setQueriesData<ApiSchemas['EventDetailDto']>({ queryKey }, data =>
          data && (queryKey[1] === eventId || data.id === eventId) ? { ...data, ...result } : data);
      }
      client.setQueriesData<InfiniteData<ApiSchemas['EventFeedPageDto']>>({ queryKey: ['public-event-feed'] }, data =>
        data && {
          ...data,
          pages: data.pages.map(page => ({
            ...page, items: page.items.map(item => item.id === eventId ? { ...item, ...result } : item),
          })),
        });
      // Подписки меняют порядок до пагинации. React Query заново строит цепочку курсоров с первой страницы.
      await Promise.all(lists.map(queryKey => client.invalidateQueries({ queryKey })));
    },
  );
  const label = subscribed ? 'Отписаться' : 'Подписаться';

  return (
    <>
      <button type="button" aria-pressed={subscribed} aria-label={label} title={label}
        disabled={mutation.isPending} onClick={mutation.submit}
        className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-sm font-semibold
          disabled:opacity-60 ${compact ? '' : 'px-3'} ${subscribed ? 'bg-zinc-800 text-white' : 'bg-[#f7d155] text-zinc-950'}`}>
        {compact ? <Bell aria-hidden size={21} weight={subscribed ? 'fill' : 'regular'} /> : label}
      </button>
      {mutation.error && <EngagementError error={mutation.error} close={mutation.reset} />}
    </>
  );
}
