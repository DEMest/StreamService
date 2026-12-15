'use client';

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import { buttonClass, panelClass, primaryClass, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';

export default function StudioEventsPage() {
  const events = useInfiniteQuery({
    queryKey: ['studio-events'],
    queryFn: ({ pageParam }) => api.get<ApiSchemas['StudioEventPageDto']>(
      pageParam ? `${studioEventsUrl}?cursor=${encodeURIComponent(pageParam)}` : studioEventsUrl,
    ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    retry: false,
  });
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  return <DashboardLayout containerClassName="max-w-4xl px-4 sm:px-6">
    <div className="space-y-5 py-4 sm:py-8">
      <Link href="/dashboard" className="inline-flex items-center max-sm:min-h-11 text-sm text-zinc-400 hover:text-white">← Студия</Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-zinc-100">Турниры</h1>
        <Link href="/dashboard/events/new" className={primaryClass}>Создать турнир</Link>
      </header>
      <section className={panelClass}>
        {events.isPending && <p role="status" className="text-sm text-zinc-400">Загружаем турниры…</p>}
        {events.isError && <p role="alert" className="text-sm text-rose-300">
          Не удалось загрузить турниры. <button className="underline" onClick={() => void events.refetch()}>Повторить</button>
        </p>}
        {events.isSuccess && !items.length && <p className="text-sm text-zinc-400">У организации пока нет турниров.</p>}
        <ul className="divide-y divide-zinc-800">
          {items.map((event) => <li key={event.id}>
            <Link href={`/dashboard/events/${event.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 hover:text-white">
              <div className="min-w-0">
                <h2 className="break-words font-medium text-zinc-100">{event.title}</h2>
                <p className="text-sm text-zinc-400">{event.startsOn === event.endsOn ? event.startsOn : `${event.startsOn} — ${event.endsOn}`}</p>
              </div>
              <span className={`text-sm ${event.publishedAt ? 'text-emerald-300' : 'text-zinc-400'}`}>{event.publishedAt ? 'Опубликован' : 'Черновик'}</span>
            </Link>
          </li>)}
        </ul>
        {events.hasNextPage && <button className={`${buttonClass} mt-3`} disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
      </section>
    </div>
  </DashboardLayout>;
}
