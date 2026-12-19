'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAssistantBusy } from '@/components/dashboard/assistant/StudioAssistantContext';
import { basicDeskUrl, organizerUrl } from '@/components/dashboard/secretary/secretary';
import { buttonClass, ErrorMessage, panelClass, primaryClass, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';
import { tournamentDates } from '@/lib/tournament';
import './tournaments.css';

export default function StudioEventsPage() {
  const router = useRouter();
  const client = useQueryClient();
  const assistantBusy = useAssistantBusy();
  const creating = useRef(false);
  const draft = useMutation({
    mutationKey: ['studio-create-draft'],
    mutationFn: () => api.post<ApiSchemas['StudioSavedDto']>(`${studioEventsUrl}/drafts`),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['studio-events'] }); },
    onError: () => { creating.current = false; },
  });

  function createDraft() {
    if (creating.current || assistantBusy) return;
    creating.current = true;
    // После ухода со страницы обновляем список без принудительного возврата в мастер.
    draft.mutate(undefined, { onSuccess: ({ id }) => router.push(`${organizerUrl(id)}?step=1`) });
  }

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

  return <DashboardLayout section="events" containerClassName="max-w-4xl px-4 sm:px-6 lg:max-w-6xl">
    <div className="studio-events space-y-5 py-4 sm:py-8">
      <Link href="/dashboard" className="inline-flex items-center max-sm:min-h-11 text-sm text-studio-muted max-lg:hover:text-white lg:hover:text-studio-primary lg:hidden">← Студия</Link>
      <header className="studio-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="catalog-kicker hidden lg:block">Студия</p>
          <h1 className="text-2xl font-semibold text-studio-title">Турниры</h1>
        </div>
        <button type="button" className={primaryClass} disabled={assistantBusy || draft.isPending || draft.isSuccess} onClick={createDraft}>
          {draft.isPending || draft.isSuccess ? 'Создаём черновик…' : 'Создать турнир'}
        </button>
      </header>
      <p className="text-sm text-studio-muted">Новый турнир сохранится как черновик. Зрители увидят его только после публикации премьеры.</p>
      <ErrorMessage error={draft.error} />
      <section aria-label="Турниры организации" className={panelClass}>
        {events.isPending && <p role="status" className="text-sm text-studio-muted">Загружаем турниры…</p>}
        {events.isError && <p role="alert" className="text-sm text-studio-red">
          Не удалось загрузить турниры. <button className="underline" onClick={() => void events.refetch()}>Повторить</button>
        </p>}
        {events.isSuccess && !items.length && <p className="text-sm text-studio-muted">У организации пока нет турниров.</p>}
        <ul className="divide-y divide-studio-line">
          {items.map((event) => <li key={event.id} className="studio-event-row lg:flex lg:items-center lg:gap-6">
            <Link href={organizerUrl(event.id)} prefetch={false}
              className="group flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 max-lg:hover:text-white lg:hover:text-studio-primary lg:flex-nowrap">
              <div className="min-w-0">
                <h2 className="break-words font-medium text-studio-title group-hover:underline">{event.title || 'Турнир без названия'}</h2>
                <p className={`text-sm text-studio-muted ${
                  event.datesPending && !event.plannedStartTime && !event.plannedEndTime ? 'hidden lg:block' : ''
                }`}>{tournamentDates(event)}</p>
              </div>
              <span data-published={!!event.publishedAt} className={`studio-publication text-sm ${event.publishedAt ? 'text-studio-success' : 'text-studio-muted'}`}>{event.publishedAt ? 'Опубликован' : 'Черновик'}</span>
            </Link>
            <div className="hidden shrink-0 gap-2 lg:flex">
              <Link href={basicDeskUrl(event.id)} prefetch={false} aria-label={`Табло · ${event.title || 'Турнир без названия'}`} className={buttonClass}>Табло</Link>
              <Link href={secretaryUrl(event.id)} prefetch={false} aria-label={`Секретарь · ${event.title || 'Турнир без названия'}`} className={buttonClass}>Секретарь</Link>
            </div>
          </li>)}
        </ul>
        {events.hasNextPage && <button className={`${buttonClass} mt-3`} disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
      </section>
    </div>
  </DashboardLayout>;
}
