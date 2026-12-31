import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { api, type ApiSchemas } from '@/lib/api';
import { secondary } from './AccountAccess';

export function EventSubscriptions({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  const subscriptions = useInfiniteQuery({
    queryKey: ['event-subscriptions', accountId],
    enabled: open,
    queryFn: ({ pageParam, signal }) => {
      const cursor = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : '';
      return api.get<ApiSchemas['EventFeedPageDto']>(`/v1/me/event-subscriptions${cursor}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextCursor,
    retry: false,
    gcTime: 0,
  });
  const events = subscriptions.data?.pages.flatMap(page => page.items) ?? [];

  return (
    <section className="space-y-3">
      <button type="button" className={secondary} aria-expanded={open} onClick={() => setOpen(!open)}>
        Подписки на турниры
      </button>
      {open && <>
        {subscriptions.isPending && <p role="status">Загружаем подписки…</p>}
        {subscriptions.isSuccess && !events.length && <p>У вас пока нет подписок.</p>}
        {events.map(event => (
          <div className="flex items-center justify-between gap-2" key={event.id}>
            <Link href={`/events/${encodeURIComponent(event.id)}`} prefetch={false}
              className="min-w-0 break-words py-3 text-sm font-medium underline">{event.title}</Link>
            <TournamentSubscription eventId={event.id} subscribed={event.subscribed} />
          </div>
        ))}
        {subscriptions.isError && <p role="alert">Не удалось загрузить подписки</p>}
        {(subscriptions.isError || subscriptions.hasNextPage) && (
          <button type="button" disabled={subscriptions.isFetching} className={secondary}
            onClick={() => subscriptions.isError && !subscriptions.isFetchNextPageError
              ? void subscriptions.refetch() : void subscriptions.fetchNextPage()}>
            {subscriptions.isError ? 'Повторить' : 'Ещё турниры'}
          </button>
        )}
      </>}
    </section>
  );
}
