'use client';

import Link from 'next/link';
import '../tournaments.css';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FormLoading } from '@/components/FormLoading';
import { useAssistantRevision, useStudioDraft } from '@/components/dashboard/assistant/StudioAssistantContext';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { Icon } from '@/components/afisha/Icon';
import { basicDeskUrl, organizerUrl } from '@/components/dashboard/secretary/secretary';
import { premiereHint } from '@/components/dashboard/tournament/premiere';
import { EventDetailsForm } from '@/components/dashboard/tournament/EventDetailsForm';
import { EventVenues } from '@/components/dashboard/tournament/EventVenues';
import { EventBouts } from '@/components/dashboard/tournament/EventBouts';
import { EventBridge } from '@/components/dashboard/tournament/EventBridge';
import { buttonClass, ErrorMessage, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';

type StudioEvent = ApiSchemas['StudioTournamentDto'];
const steps = ['Событие', 'Ковры', 'Схватки', 'Интеграция'] as const;

function Steps({ step, available, select, disabled }: { step: number; available: number; select: (step: number) => void; disabled?: boolean }) {
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    // После сохранения длинной формы следующий шаг должен начинаться с заголовка.
    const node = tabs.current;
    if (node && node.getBoundingClientRect().top < 0) node.scrollIntoView({ block: 'start' });
  }, [step]);

  return <nav ref={tabs} className="studio-steps" aria-label="Шаги мастера">
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {steps.map((label, index) => <li key={label}>
        <button type="button" onClick={() => { select(index); }} disabled={disabled || (index === 3 ? !available : index > available)} aria-current={index === step ? 'step' : undefined}
          className="min-h-12 w-full rounded-lg border border-studio-line px-2 py-2 text-sm text-studio-label hover:border-zinc-600 aria-[current=step]:border-studio-primary aria-[current=step]:bg-studio-soft aria-[current=step]:text-studio-primary disabled:opacity-40 sm:px-4">
          {index + 1}. {label}
        </button>
      </li>)}
    </ol>
  </nav>;
}

function TournamentWizard({ event, refresh, requestedStep }: {
  event: StudioEvent; refresh: () => Promise<unknown>; requestedStep?: string;
}) {
  const confirm = useStudioConfirm();
  const available = event.venues.length ? 2 : 1;
  const openDetails = !event.publishedAt && (!event.title || !event.venues.length || event.assistantMessages?.length);
  const initialStep = requestedStep === '1' || (!requestedStep && openDetails) ? 0
    : requestedStep === '2' ? 1 : requestedStep === '4' ? 3 : available;
  const [activeStep, setActiveStep] = useState(initialStep);
  const previousStep = useRef(requestedStep);
  // Список ковров Arena можно получить ещё до создания площадок в Студии.
  const step = activeStep === 3 ? 3 : Math.min(activeStep, available);
  const [deleteError, setDeleteError] = useState<unknown>();
  const [deleting, setDeleting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [partnerDirty, setPartnerDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const assistantBusy = useStudioDraft({
    id: event.id, title: event.title, editable: !event.publishedAt, dirty: dirty || partnerDirty, busy: saving || deleting,
  });
  const busy = assistantBusy || saving || deleting;
  const title = event.title || 'Турнир без названия';
  const hint = premiereHint(event);
  const router = useRouter();
  const client = useQueryClient();
  const path = `${studioEventsUrl}/${event.id}`;

  async function changeStep(next: number, saved = false) {
    if ((partnerDirty || (dirty && !saved)) && !await confirm('Перейти на другой шаг? Несохранённые правки будут потеряны.', 'Перейти')) return false;
    setDirty(false);
    setPartnerDirty(false);
    setActiveStep(next);
    return true;
  }

  async function setStep(next: number, saved = false) {
    if (step === next || assistantBusy || !await changeStep(next, saved)) return;
    router.replace(`${organizerUrl(event.id)}?step=${next + 1}`, { scroll: false });
  }

  // Ссылка из панели меняет только query-параметр, мастер остаётся смонтированным.
  useEffect(() => {
    if (busy || previousStep.current === requestedStep) return;
    previousStep.current = requestedStep;
    if (initialStep !== step) void changeStep(initialStep).then(changed => {
      if (!changed && previousStep.current === requestedStep) {
        router.replace(`${organizerUrl(event.id)}?step=${step + 1}`, { scroll: false });
      }
    });
  });

  async function remove() {
    if (!await confirm(`Удалить турнир «${title}» вместе с коврами и расписанием?`, 'Удалить турнир')) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(path);
      await client.invalidateQueries({ queryKey: ['studio-events'] });
      router.push('/dashboard/events');
    } catch (reason) {
      setDeleteError(reason);
      setDeleting(false);
    }
  }

  return <>
    <header className="studio-heading studio-event-heading">
      <div className="min-w-0">
        <h1 className="break-words text-2xl font-semibold text-studio-title">{title}</h1>
        {event.delegated && <p className="mt-1 text-sm text-studio-accent">Передан в исполнение</p>}
        <p data-published={!!event.publishedAt} className={`studio-publication mt-1 text-sm ${event.publishedAt ? 'text-studio-success' : 'text-studio-muted'}`}>
          {event.publishedAt ? 'Опубликован' : 'Черновик · скрыт от зрителей'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={basicDeskUrl(event.id)} className={buttonClass}>Табло</Link>
        <Link href={secretaryUrl(event.id)} className={buttonClass}>Секретарь</Link>
        {event.publishedAt && <Link href={`/events/${encodeURIComponent(event.id)}`} className={buttonClass} aria-label="Открыть для зрителей">Зрителям <Icon name="arrow" size={16} /></Link>}
      </div>
    </header>
    <Steps step={step} available={available} disabled={busy} select={setStep} />
    {!event.publishedAt && step !== 2 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-studio-label">
      <p className="min-w-0 flex-1 basis-64">{hint || 'Турнир готов к публикации премьеры.'}</p>
      {!hint && <button type="button" className={buttonClass} disabled={busy} onClick={() => setStep(2)}>К публикации</button>}
    </div>}
    {step === 0 && <fieldset className="min-w-0 disabled:pointer-events-none" disabled={busy}>
      <div className="studio-event-jumps">
        <a href="#poster">Афиша <Icon name="art" size={17} /></a>
        <a href="#partner">Партнёр <Icon name="next" size={16} /></a>
      </div>
      <EventDetailsForm event={event} refresh={refresh} onEdit={() => setDirty(true)} onPartnerDirtyChange={setPartnerDirty} save={async (input) => {
        if (busy) return;
        setSaving(true);
        try {
          await api.patch(path, input);
          await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['studio-events'] })]);
          setDirty(false);
          await setStep(1, true);
        } finally {
          setSaving(false);
        }
      }} />
    </fieldset>}
    {step === 3 && <EventBridge event={event} editVenues={() => setStep(1)}
      disabled={busy} refresh={refresh} />}
    {(step === 1 || step === 2) && <fieldset className="min-w-0 disabled:pointer-events-none" disabled={busy} onChange={() => setDirty(true)}>
      {step === 1 && <EventVenues event={event} refresh={async () => {
        await refresh();
        setDirty(false);
      }} next={() => setStep(2)} />}
      {step === 2 && <EventBouts event={event} refresh={async () => {
        await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['studio-events'] })]);
        setDirty(false);
      }} />}
    </fieldset>}
    {!event.delegated && step === 0 && (!event.startedAt || event.endedAt) && <div className="space-y-2">
      <button type="button" className="studio-button studio-remove disabled:opacity-50" onClick={() => void remove()} disabled={busy}>
        {deleting ? 'Удаляем турнир…' : 'Удалить турнир'}
      </button>
      <ErrorMessage error={deleteError} />
    </div>}
  </>;
}

function NewTournament() {
  const router = useRouter();
  const client = useQueryClient();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const assistantBusy = useStudioDraft({ id: 'new', title: '', editable: false, dirty, busy: saving });
  return <>
    <h1 className="text-2xl font-semibold text-studio-title">Новый турнир</h1>
    <Steps step={0} available={0} select={() => {}} />
    <fieldset className="min-w-0 disabled:pointer-events-none" disabled={assistantBusy || saving}>
      <EventDetailsForm onEdit={() => setDirty(true)} save={async (input) => {
        if (assistantBusy || saving) return;
        setSaving(true);
        try {
          const { id } = await api.post<ApiSchemas['StudioSavedDto']>(studioEventsUrl, input);
          await client.invalidateQueries({ queryKey: ['studio-events'] });
          setDirty(false);
          router.replace(`${organizerUrl(id)}?step=1`);
        } catch (reason) {
          setSaving(false);
          throw reason;
        }
      }} />
    </fieldset>
  </>;
}

export default function StudioEventPage({ params, searchParams }: {
  params: { eventId: string }; searchParams: { step?: string };
}) {
  const eventId = params.eventId;
  const revision = useAssistantRevision(eventId);
  const isNew = eventId === 'new';
  const query = useQuery({
    queryKey: ['studio-event', eventId],
    queryFn: () => api.get<StudioEvent>(`${studioEventsUrl}/${encodeURIComponent(eventId)}`),
    enabled: !isNew, retry: false, gcTime: 0,
  });

  return (
    <div className="studio-tournament">
      <Link href="/dashboard/events" className="studio-back"><Icon name="back" size={16} /> Турниры</Link>
      {isNew ? <NewTournament /> : <>
        {query.isPending && (query.isPaused ? <p role="status">Ждём подключения к сети…</p> : <FormLoading>Загружаем турнир…</FormLoading>)}
        {query.isError && <p role="alert" className="text-sm text-studio-red">
          {query.error instanceof ApiRequestError && query.error.status === 404 ? 'Турнир не найден.' : <>
            Не удалось загрузить турнир. <button className="underline" onClick={() => void query.refetch()}>Повторить</button>
          </>}
        </p>}
        {query.isSuccess && <TournamentWizard key={`${eventId}:${revision}`} event={query.data} refresh={query.refetch}
          requestedStep={searchParams.step} />}
      </>}
    </div>
  );
}
