'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { TournamentArtwork } from '@/components/dashboard/tournament/TournamentArtwork';
import { Icon } from '@/components/afisha/Icon';
import { Art } from '@/components/afisha/Art';
import { FormLoading } from '@/components/FormLoading';
import { useAssistantBusy } from '@/components/dashboard/assistant/StudioAssistantContext';
import { basicDeskUrl, organizerUrl } from '@/components/dashboard/secretary/secretary';
import { buttonClass, ErrorMessage, inputClass, panelClass, primaryClass, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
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

  const [orgId, setOrgId] = useState('');
  const events = useInfiniteQuery({
    queryKey: orgId ? ['studio-events', orgId] : ['studio-events'],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (orgId) params.set('orgId', orgId);
      if (pageParam) params.set('cursor', pageParam);
      return api.get<ApiSchemas['StudioEventPageDto']>(studioEventsUrl + (params.size ? '?' + params : ''));
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: query => query.state.data?.pages.some(page =>
      page.delegated || page.items.some(item => item.executions?.some(grant => grant.pending))) ? 30_000 : false,
    retry: false,
  });
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];
  const delegated = events.data?.pages[0]?.delegated;
  const organizations = events.data?.pages[0]?.organizations ?? [];
  const organizer = !!events.data && !delegated;
  const busy = assistantBusy || draft.isPending || draft.isSuccess;

  if (events.isPending) return events.isPaused
    ? <p role="status" className="py-4 text-studio-muted">Ждём подключения к сети…</p>
    : <FormLoading>Загружаем турниры…</FormLoading>;

  return <>
    <div className="studio-events">
      <header className="studio-heading flex flex-wrap items-center justify-between gap-3">
        <h1>Турниры{events.data && <span className="studio-count">
          {String(items.length).padStart(2, '0')}{events.hasNextPage && '+'}
        </span>}</h1>
        {organizer && <div className="studio-event-actions flex flex-wrap gap-2">
          <button type="button" className={primaryClass} disabled={busy} onClick={createDraft}>
            {draft.isPending || draft.isSuccess ? 'Создаём черновик…' : 'Создать турнир'}
          </button>
          <button type="button" className={buttonClass} disabled={busy} aria-haspopup="dialog" onClick={() => setAssignment({})}>
            Передать в исполнение
          </button>
        </div>}
      </header>
      <ErrorMessage error={draft.error} />
      {(orgId || organizations.length > 1) && <select aria-label="Организация" className={inputClass}
        value={orgId} onChange={event => setOrgId(event.target.value)}>
        <option value="">Все организации</option>
        {orgId && !organizations.some(org => org.id === orgId) && <option value={orgId}>Организация недоступна</option>}
        {organizations.map(org => <option key={org.id} value={org.id}>{org.name} · @{org.slug}</option>)}
      </select>}
      <section aria-label={delegated ? 'Турниры в исполнении' : 'Турниры организации'} className={panelClass}>
        {events.isError && <p role="alert" className="text-sm text-studio-red">
          Не удалось загрузить турниры. <button className="underline" onClick={() => void events.refetch()}>Повторить</button>
        </p>}
        {events.isSuccess && !items.length && <div className="studio-events-empty">
          <div>
            <h2>{delegated ? 'Турниров пока нет' : 'Первый турнир'}</h2>
            <p>{delegated ? 'Вам пока не передали ни одного турнира.' :
              'Создайте черновик или поручите подготовку исполнителю. Зрители увидят только организатора.'}</p>
          </div>
          <Art art="throw" />
        </div>}
        <ul className="divide-y divide-studio-line">
          {items.map(event => <li key={event.id} className="studio-event-row">
            <Link href={organizerUrl(event.id)} prefetch={false} className="studio-event-open">
              <TournamentArtwork {...event} />
              <div>
                <div className="studio-event-meta">
                  <span data-published={!!event.publishedAt} className="studio-publication">
                    {event.publishedAt ? 'Опубликован' : 'Черновик'}
                  </span>
                  <span className="studio-meta">{tournamentDates(event)}</span>
                </div>
                <h2 data-long={(event.title?.length ?? 0) > 34}>{event.title || 'Турнир без названия'}</h2>
                {(event.discipline || event.sport) && <p className="studio-sport">{event.discipline || event.sport}</p>}
                <ExecutionStatus event={event} delegated={delegated} />
              </div>
              <Icon name="next" size={20} />
            </Link>
            <div className="studio-event-links flex flex-wrap gap-2">
              {organizer && <button type="button" className={buttonClass} aria-haspopup="dialog"
                aria-label={`${event.executions?.length ? 'Доступы' : 'Передать в исполнение'} · ${event.title || 'Турнир без названия'}`}
                disabled={busy} onClick={() => setAssignment({ event })}>
                {event.executions?.length ? 'Доступы' : 'Передать'}
              </button>}
              <Link href={basicDeskUrl(event.id)} prefetch={false} aria-label={`Табло · ${event.title || 'Турнир без названия'}`} className={buttonClass}>Табло</Link>
              <Link href={secretaryUrl(event.id)} prefetch={false}
                aria-label={`Секретарь · ${event.title || 'Турнир без названия'}`} className={primaryClass}>Секретарь</Link>
            </div>
          </li>)}
        </ul>
        {events.hasNextPage && <button className={`${buttonClass} mt-3`} disabled={events.isFetchingNextPage}
          onClick={() => void events.fetchNextPage()}>Ещё турниры</button>}
      </section>
    </div>
    {organizer && assignment && <ExecutorDialog event={assignment.event} draft={!assignment.event} onClose={() => setAssignment(undefined)} />}
  </>;
}
