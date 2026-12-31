'use client';

import { useState } from 'react';
import { inputClass } from '@/components/dashboard/tournament/StudioFields';
import { eventNames, streamName, type Access, type Executor } from './access';

export type Permissions = Pick<Executor, 'events' | 'streamIds'> & {
  createDraft?: boolean; draftCanAssignSecretaries?: boolean; draftCanUseAssistant?: boolean;
};

export function initialPermissions(person?: Executor, eventId?: string, draft?: boolean): Permissions {
  const events = person?.events ?? [];
  return {
    events: eventId && !events.some(grant => grant.eventId === eventId)
      ? [...events, { eventId, canAssignSecretaries: false }] : events,
    streamIds: person?.streamIds ?? [],
    ...(draft && { createDraft: true, draftCanAssignSecretaries: false }),
  };
}

function EventChoice({ title, checked, canAssign, canUseAssistant, toggle, setSecretaries, setAssistant }: {
  title: string; checked: boolean; canAssign: boolean; canUseAssistant: boolean;
  toggle: (value: boolean) => void; setSecretaries: (value: boolean) => void; setAssistant: (value: boolean) => void;
}) {
  return <div className="flex flex-wrap items-center justify-between gap-x-3 px-3">
    <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 py-2">
      <input type="checkbox" className="size-4 shrink-0" checked={checked} onChange={e => toggle(e.target.checked)} />
      {title}
    </label>
    {checked && <div className="flex w-full flex-wrap gap-x-4 pb-1 pl-6 text-xs">
      <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input type="checkbox" className="size-4 shrink-0" checked={canAssign} aria-label={`Назначать секретарей · ${title}`}
          onChange={e => setSecretaries(e.target.checked)} />
        Назначать секретарей
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input type="checkbox" className="size-4 shrink-0" checked={canUseAssistant} aria-label={`ИИ-помощник · ${title}`}
          onChange={e => setAssistant(e.target.checked)} />
        ИИ-помощник
      </label>
    </div>}
  </div>;
}

export const keyNotice = 'Скопированные ключи продолжат работать после отзыва доступа. Смените их в настройках канала после эфира, чтобы не прервать трансляцию.'

export function PermissionsFields({ data, value, onChange, previous }: {
  data: Access; value: Permissions; onChange: (value: Permissions) => void; previous?: Executor;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const events = Array.from(eventNames(data.events)).filter(([, title]) => !term || title.toLowerCase().includes(term));
  const streams = data.streams.filter(item => !term || streamName(item).toLowerCase().includes(term));
  const choices = new Map(value.events.map(grant => [grant.eventId, grant]));
  const selected = new Set(value.streamIds);
  const removedStreams = previous?.accountId && previous.streamIds.some(id => !selected.has(id));

  function setEvent(eventId: string, checked: boolean, patch?: { canAssignSecretaries?: boolean; canUseAssistant?: boolean }) {
    const next = new Map(choices);
    if (checked) next.set(eventId, {
      eventId, canAssignSecretaries: false,
      ...(previous?.events.some(e => e.eventId === eventId && e.canUseAssistant) && { canUseAssistant: false }),
      ...choices.get(eventId), ...patch,
    });
    else next.delete(eventId);
    onChange({ ...value, events: Array.from(next.values()) });
  }

  return <>
    {data.events.length + data.streams.length > 6 && <input type="search" className={inputClass}
      placeholder="Турнир или канал" aria-label="Поиск по турнирам и трансляциям"
      value={query} onChange={e => setQuery(e.target.value)} />}
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold text-studio-title">Турниры · {choices.size + Number(!!value.createDraft)}</legend>
      <p className="text-studio-muted">Исполнитель сможет редактировать, публиковать и проводить выбранные турниры.</p>
      <div className="max-h-60 divide-y divide-studio-line overflow-y-auto rounded-xl border border-studio-line">
        <EventChoice title="Создать пустой черновик" checked={!!value.createDraft} canAssign={!!value.draftCanAssignSecretaries}
          canUseAssistant={!!value.draftCanUseAssistant}
          toggle={checked => onChange({
            ...value, createDraft: checked, draftCanAssignSecretaries: false, draftCanUseAssistant: false,
          })}
          setAssistant={checked => onChange({ ...value, draftCanUseAssistant: checked })}
          setSecretaries={checked => onChange({ ...value, draftCanAssignSecretaries: checked })} />
        {events.map(([id, title]) => <EventChoice key={id} title={title} checked={choices.has(id)}
          canAssign={!!choices.get(id)?.canAssignSecretaries} toggle={checked => setEvent(id, checked)}
          canUseAssistant={!!choices.get(id)?.canUseAssistant}
          setAssistant={canUseAssistant => setEvent(id, true, { canUseAssistant })}
          setSecretaries={canAssignSecretaries => setEvent(id, true, { canAssignSecretaries })} />)}
        {term && !events.length && <p className="p-3 text-studio-muted">Турниры не найдены.</p>}
      </div>
      {(choices.size > 0 || value.createDraft) && <p className="text-xs leading-relaxed text-studio-muted">
        Ответы ИИ расходуются из пакета организации. У каждого исполнителя свои чаты для каждого турнира.
      </p>}
    </fieldset>
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold text-studio-title">Трансляции · {selected.size}</legend>
      {data.streams.length > 0 && <p className={selected.size ? 'text-studio-warning' : 'text-studio-muted'}>
        Полное управление, включая настройки, ключи вещания и просмотра. Удалять каналы может только организатор.
      </p>}
      {streams.length ? <div className="max-h-52 divide-y divide-studio-line overflow-y-auto rounded-xl border border-studio-line">
        {streams.map(item => <label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2">
          <input type="checkbox" className="size-4 shrink-0" checked={selected.has(item.id)} onChange={e => {
            const streamIds = e.target.checked ? [...value.streamIds, item.id] : value.streamIds.filter(id => id !== item.id);
            onChange({ ...value, streamIds });
          }} />
          {streamName(item)}
        </label>)}
      </div> : <p className="text-studio-muted">{term ? 'Трансляции не найдены.' : 'У организации пока нет каналов.'}</p>}
      {(removedStreams || selected.size > 0) && <p className="text-studio-warning">{keyNotice}</p>}
    </fieldset>
  </>;
}
