'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAssistantBusy } from '@/components/dashboard/assistant/StudioAssistantContext';
import { basicDeskUrl, organizerUrl } from '@/components/dashboard/secretary/secretary';
import { buttonClass, ErrorMessage, panelClass, primaryClass, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';
import { tournamentDates } from '@/lib/tournament';
import { ExecutorDialog, ExecutionStatus, type StudioEventItem } from './ExecutorDialog';
import './tournaments.css';

export default function StudioEventsPage() {
  const router = useRouter();
  const client = useQueryClient();
  const assistantBusy = useAssistantBusy();
  const [assignment, setAssignment] = useState<{ event?: StudioEventItem }>();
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
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.delegated || page.items.some(item => item.executions?.some(grant => grant.pending))) ? 30_000 : false,
    retry: false,
  });
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];
  const delegated = events.data?.pages[0]?.delegated;
  const organizer = !!events.data && !delegated;
  const busy = assistantBusy || draft.isPending || draft.isSuccess;

  return <DashboardLayout section={events.data ? 'events' : undefined} delegated={delegated}
    hasDelegatedStreams={events.data?.pages[0]?.hasDelegatedStreams}
    containerClassName="max-w-4xl px-4 sm:px-6 lg:max-w-6xl">
    <div className="studio-events space-y-5 py-4 sm:py-8">
      {organizer && <div className="flex items-center justify-between gap-4 text-sm text-studio-muted lg:hidden">
        <Link className="py-3" href="/dashboard">← Студия</Link>
        <Link className="py-3" href="/dashboard/access">Все доступы</Link>
      </div>}
      <header className="studio-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={delegated ? 'catalog-kicker text-studio-muted' : 'catalog-kicker hidden lg:block'}>Студия</p>
          <h1 className="text-2xl font-semibold text-studio-title">Турниры</h1>
        </div>
        {organizer && <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:grow">
          <button type="button" className={primaryClass} disabled={busy} onClick={createDraft}>
            {draft.isPending || draft.isSuccess ? 'Создаём черновик…' : 'Создать турнир'}
          </button>
          <button type="button" className={buttonClass} disabled={busy} aria-haspopup="dialog" onClick={() => setAssignment({})}>
            Передать в исполнение
          </button>
        </div>}
      </header>
      {organizer && <p className="text-sm text-studio-muted">Создайте черновик сами или поручите подготовку исполнителям. Зрители увидят только организатора.</p>}
      <ErrorMessage error={draft.error} />
      <section aria-label={delegated ? 'Турниры в исполнении' : 'Турниры организации'} className={panelClass}>
        {events.isPending && <p role="status" className="text-sm text-studio-muted">Загружаем турниры…</p>}
        {events.isError && <p role="alert" className="text-sm text-studio-red">
          Не удалось загрузить турниры. <button className="underline" onClick={() => void events.refetch()}>Повторить</button>
        </p>}
        {events.isSuccess && !items.length && <p className="text-sm text-studio-muted">
          {delegated ? 'Вам пока не передали ни одного турнира.' : 'У организации пока нет турниров.'}
        </p>}
        <ul className="divide-y divide-studio-line">
          {items.map((event) => <li key={event.id} className="studio-event-row flex flex-wrap items-center gap-x-6 max-lg:pb-3">
            <Link href={organizerUrl(event.id)} prefetch={false}
              className="group flex min-w-0 flex-auto basis-80 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 max-lg:hover:text-white lg:hover:text-studio-primary lg:flex-nowrap">
              <div className="min-w-0">
                <h2 className="break-words font-medium text-studio-title group-hover:underline">{event.title || 'Турнир без названия'}</h2>
                <p className={`text-sm text-studio-muted ${
                  event.datesPending && !event.plannedStartTime && !event.plannedEndTime ? 'hidden lg:block' : ''
                }`}>{tournamentDates(event)}</p>
                <ExecutionStatus event={event} delegated={delegated} />
              </div>
              <span data-published={!!event.publishedAt} className={`studio-publication text-sm ${event.publishedAt ? 'text-studio-success' : 'text-studio-muted'}`}>{event.publishedAt ? 'Опубликован' : 'Черновик'}</span>
            </Link>
            <div className="flex flex-wrap gap-2">
              {organizer && <button type="button" className={buttonClass} aria-haspopup="dialog"
                aria-label={`${event.executions?.length ? 'Доступы' : 'Передать в исполнение'} · ${event.title || 'Турнир без названия'}`}
                disabled={busy} onClick={() => setAssignment({ event })}>
                {event.executions?.length ? 'Доступы' : 'Передать'}
              </button>}
              <Link href={basicDeskUrl(event.id)} prefetch={false} aria-label={`Табло · ${event.title || 'Турнир без названия'}`} className={buttonClass}>Табло</Link>
              <Link href={secretaryUrl(event.id)} prefetch={false} aria-label={`Секретарь · ${event.title || 'Турнир без названия'}`} className={buttonClass}>Секретарь</Link>
            </div>
          </li>)}
        </ul>
        {events.hasNextPage && <button className={`${buttonClass} mt-3`} disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
      </section>
    </div>
    {organizer && assignment && <ExecutorDialog event={assignment.event} draft={!assignment.event} onClose={() => setAssignment(undefined)} />}
  </DashboardLayout>;
}
