'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DashboardLayout } from '@/components/DashboardLayout';
import { DraftAssistant, useDraft } from '@/components/dashboard/tournament/DraftAssistant';
import { premiereHint } from '@/components/dashboard/tournament/premiere';
import { EventDetailsForm } from '@/components/dashboard/tournament/EventDetailsForm';
import { EventVenues } from '@/components/dashboard/tournament/EventVenues';
import { EventBouts } from '@/components/dashboard/tournament/EventBouts';
import { buttonClass, ErrorMessage, studioEventsUrl } from '@/components/dashboard/tournament/StudioFields';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';

type StudioEvent = ApiSchemas['StudioTournamentDto'];
const steps = ['Событие', 'Ковры', 'Схватки'] as const;

function Steps({ step, available, select, disabled }: { step: number; available: number; select: (step: number) => void; disabled?: boolean }) {
  return <nav aria-label="Шаги мастера">
    <ol className="grid grid-cols-3 gap-2">
      {steps.map((label, index) => <li key={label}>
        <button type="button" onClick={() => select(index)} disabled={disabled || index > available} aria-current={index === step ? 'step' : undefined}
          className="min-h-12 w-full rounded-lg border border-zinc-800 px-2 py-2 text-sm text-zinc-300 hover:border-zinc-600 aria-[current=step]:border-brand aria-[current=step]:bg-brand/10 aria-[current=step]:text-white disabled:opacity-40 sm:px-4">
          {index + 1}. {label}
        </button>
      </li>)}
    </ol>
  </nav>;
}

function TournamentWizard({ event, refresh, requestedStep, assistantSaved }: {
  event: StudioEvent; refresh: () => Promise<unknown>; requestedStep?: string; assistantSaved: () => void;
}) {
  const available = event.venues.length ? 2 : 1;
  const openDetails = !event.publishedAt && (!event.title || !event.venues.length || event.assistantMessages?.length);
  const initialStep = requestedStep === '1' || (!requestedStep && openDetails) ? 0 : requestedStep === '2' ? 1 : available;
  const [activeStep, setActiveStep] = useState(initialStep);
  const step = Math.min(activeStep, available);
  const [deleteError, setDeleteError] = useState<unknown>();
  const [deleting, setDeleting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [partnerDirty, setPartnerDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const draft = useDraft({ eventId: event.id, dirty: dirty || partnerDirty, saved: assistantSaved });
  const busy = !!draft.busy || saving || deleting;
  const title = event.title || 'Турнир без названия';
  const hint = premiereHint(event);
  const router = useRouter();
  const client = useQueryClient();
  const path = `${studioEventsUrl}/${event.id}`;

  function setStep(next: number, saved = false) {
    if (step === next || draft.busy) return;
    if ((partnerDirty || (dirty && !saved)) && !window.confirm('Перейти на другой шаг? Несохранённые правки будут потеряны.')) return;
    setDirty(false);
    setPartnerDirty(false);
    setActiveStep(next);
    router.replace(`/dashboard/events/${event.id}?step=${next + 1}`, { scroll: false });
  }

  async function remove() {
    if (!window.confirm(`Удалить турнир «${title}» вместе с коврами и расписанием?`)) return;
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
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="break-words text-2xl font-semibold text-zinc-100">{title}</h1>
        <p className={`mt-1 text-sm ${event.publishedAt ? 'text-emerald-300' : 'text-zinc-400'}`}>
          {event.publishedAt ? 'Опубликован' : 'Черновик · скрыт от зрителей'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href={secretaryUrl(event.id)} className={buttonClass}>Секретарь</Link>
        {event.publishedAt && <Link href={`/events/${encodeURIComponent(event.id)}`} className={buttonClass}>Открыть для зрителей</Link>}
      </div>
    </header>
    <Steps step={step} available={available} disabled={busy} select={setStep} />
    {!event.publishedAt && step !== 2 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-300">
      <p className="min-w-0 flex-1 basis-64">{hint || 'Турнир готов к публикации премьеры.'}</p>
      {!hint && <button type="button" className={buttonClass} disabled={busy} onClick={() => setStep(2)}>К публикации</button>}
    </div>}
    {step === 0 && !event.publishedAt && <DraftAssistant draft={draft} messages={event.assistantMessages} disabled={deleting || saving} />}
    {step === 0 && <fieldset className="min-w-0 disabled:pointer-events-none" disabled={busy}>
      <EventDetailsForm event={event} refresh={refresh} onEdit={() => setDirty(true)} onPartnerDirtyChange={setPartnerDirty} save={async (input) => {
        setSaving(true);
        try {
          await api.patch(path, input);
          await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['studio-events'] })]);
          setDirty(false);
          setStep(1, true);
        } finally {
          setSaving(false);
        }
      }} />
    </fieldset>}
    {step === 1 && <EventVenues event={event} refresh={refresh} next={() => setStep(2)} />}
    {step === 2 && <EventBouts event={event} refresh={async () => {
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['studio-events'] })]);
    }} />}
    {step === 0 && (!event.startedAt || event.endedAt) && <div className="space-y-2">
      <button type="button" className="min-h-10 text-sm text-rose-300 hover:underline disabled:opacity-50" onClick={() => void remove()} disabled={busy}>
        {deleting ? 'Удаляем турнир…' : 'Удалить турнир'}
      </button>
      <ErrorMessage error={deleteError} />
    </div>}
  </>;
}

export default function StudioEventPage({ params, searchParams }: {
  params: { eventId: string }; searchParams: { step?: string };
}) {
  const router = useRouter();
  const client = useQueryClient();
  const eventId = params.eventId;
  const [assistantVersion, setAssistantVersion] = useState(0);
  const isNew = eventId === 'new';
  const query = useQuery({
    queryKey: ['studio-event', eventId],
    queryFn: () => api.get<StudioEvent>(`${studioEventsUrl}/${encodeURIComponent(eventId)}`),
    enabled: !isNew, retry: false,
  });

  return <DashboardLayout section="events" eventId={query.data?.id} containerClassName="max-w-4xl px-4 sm:px-6">
    <div className="space-y-5 py-8">
      <Link href="/dashboard/events" className="text-sm text-zinc-400 hover:text-white">← Турниры</Link>
      {isNew ? <>
        <h1 className="text-2xl font-semibold text-zinc-100">Новый турнир</h1>
        <Steps step={0} available={0} select={() => {}} />
        <EventDetailsForm save={async (input) => {
          const { id } = await api.post<ApiSchemas['StudioSavedDto']>(studioEventsUrl, input);
          await client.invalidateQueries({ queryKey: ['studio-events'] });
          router.replace(`/dashboard/events/${id}?step=1`);
        }} />
      </> : <>
        {query.isPending && <p role="status" className="text-sm text-zinc-400">Загружаем турнир…</p>}
        {query.isError && <p role="alert" className="text-sm text-rose-300">
          {query.error instanceof ApiRequestError && query.error.status === 404 ? 'Турнир не найден.' : <>
            Не удалось загрузить турнир. <button className="underline" onClick={() => void query.refetch()}>Повторить</button>
          </>}
        </p>}
        {query.data && <TournamentWizard key={`${eventId}:${assistantVersion}`} event={query.data} refresh={() => query.refetch()}
          requestedStep={assistantVersion ? '1' : searchParams.step} assistantSaved={() => setAssistantVersion(version => version + 1)} />}
      </>}
    </div>
  </DashboardLayout>;
}
