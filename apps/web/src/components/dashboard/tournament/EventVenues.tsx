'use client';

import { useStudioConfirm } from '../StudioConfirm';
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { channelName } from '../channel';
import { LayoutEditor } from '../LayoutEditor';
import { buttonClass, ErrorMessage, Field, ScheduleHeading, inputClass, optionalText, panelClass, primaryClass, studioEventsUrl } from './StudioFields';

type StudioEvent = ApiSchemas['StudioTournamentDto'];
type Venue = ApiSchemas['StudioTournamentVenueDto'];
type Stream = {
  id: string; slug: string; name: string; feedMode: string;
  isPublic: boolean; isLive: boolean; previewImagePath?: string | null; hasPreview?: boolean;
};
type Source = 'none' | 'full' | 'quad';

function VenueForm({ eventId, venue, nextNumber, streams, saved, cancel }: {
  eventId: string; venue?: Venue; nextNumber: number; streams: Stream[];
  saved: () => Promise<unknown>; cancel: () => void;
}) {
  const [source, setSource] = useState<Source>(venue?.streamId ? venue.quad ? 'quad' : 'full' : 'none');
  const [streamId, setStreamId] = useState(venue?.streamId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const choices = source === 'quad' ? streams.filter((stream) => stream.feedMode === 'composite') : streams;
  const path = `${studioEventsUrl}/${eventId}/venues`;

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (busy) return;
    const fields = new FormData(form.currentTarget);
    setBusy(true);
    setError(null);
    const input: ApiSchemas['StudioVenueInputDto'] = {
      number: Number(fields.get('number')), name: optionalText(String(fields.get('name'))),
      ...(!venue?.streamLocked && {
        streamId: source === 'none' ? null : streamId, quad: source === 'quad' ? Number(fields.get('quad')) : null,
      }),
    };
    try {
      if (venue) await api.patch(`${path}/${venue.id}`, input);
      else await api.post(path, input);
      await saved();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <form aria-label={venue ? `Ковёр ${venue.number}` : 'Новый ковёр'} onSubmit={submit} className="studio-schedule-form space-y-4 rounded-lg border border-studio-line bg-studio-soft p-4">
    <ScheduleHeading>{venue ? `Ковёр ${venue.number}` : 'Новый ковёр'}</ScheduleHeading>
    <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <Field label="Номер ковра"><input name="number" type="number" min={1} max={2147483647} defaultValue={venue?.number ?? nextNumber} required className={inputClass} /></Field>
      <Field label="Название ковра"><input name="name" maxLength={100} defaultValue={venue?.name ?? ''} className={inputClass} /></Field>
      {venue?.streamLocked ? <p className="text-sm text-studio-muted">Трансляция подключена. Менять источник может только организатор или исполнитель с доступом к ней.</p> :
      <Field label="Источник видео"><select value={source} className={inputClass} onChange={(e) => {
        const value = e.target.value as Source;
        setSource(value);
        if (value === 'quad' && !streams.some((stream) => stream.id === streamId && stream.feedMode === 'composite')) setStreamId('');
      }}>
        <option value="none">Без видео — только табло</option>
        <option value="full">Свой поток</option>
        <option value="quad">Четверть общего кадра</option>
      </select></Field>}
      {source !== 'none' && <Field label="Поток"><select value={streamId} onChange={(e) => setStreamId(e.target.value)} required className={inputClass}>
        <option value="">Выберите поток</option>
        {choices.map((stream) => <option key={stream.id} value={stream.id}>{channelName(stream)}{stream.isPublic ? '' : ' (закрытый)'}</option>)}
      </select></Field>}
      {source === 'quad' && <Field label="Четверть кадра"><select name="quad" defaultValue={venue?.quad ?? 1} className={inputClass}>
        <option value="1">1 · Верхняя левая</option><option value="2">2 · Верхняя правая</option>
        <option value="3">3 · Нижняя левая</option><option value="4">4 · Нижняя правая</option>
      </select></Field>}
    </fieldset>
    {source !== 'none' && choices.length === 0 && <p className="text-sm text-studio-muted">
      {source === 'quad' ? 'У организации пока нет композитных потоков.' : 'У организации пока нет потоков.'}
    </p>}
    <ErrorMessage error={error} />
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={primaryClass} disabled={busy}>Сохранить ковёр</button>
      <button type="button" className={buttonClass} onClick={cancel} disabled={busy}>Отмена</button>
    </div>
  </form>;
}

export function EventVenues({ event, refresh, next }: {
  event: StudioEvent; refresh: () => Promise<unknown>; next: () => void;
}) {
  const confirm = useStudioConfirm();
  const [editing, setEditing] = useState<string>();
  const [deleting, setDeleting] = useState<string>();
  const [error, setError] = useState<unknown>();
  const streams = useQuery({
    queryKey: event.delegated ? ['studio-event-streams', event.id] : ['org-streams-list'],
    queryFn: () => api.get<Stream[]>(event.delegated ? `${studioEventsUrl}/${event.id}/streams` : '/v1/org/streams'),
  });
  const selected = event.venues.find(({ id }) => editing === id);

  async function remove(venue: Venue) {
    if (!await confirm(`Удалить ковёр ${venue.number}?`, 'Удалить')) return;
    setDeleting(venue.id);
    setError(null);
    try {
      await api.delete(`${studioEventsUrl}/${event.id}/venues/${venue.id}`);
      await refresh();
    } catch (reason) {
      setError(reason);
    } finally {
      setDeleting(undefined);
    }
  }

  return <section className={`${panelClass} studio-schedule space-y-4`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold text-studio-title">Ковры <span className="studio-count">{event.venues.length}</span></h2>
      <button type="button" className={primaryClass} onClick={() => setEditing('new')} disabled={editing !== undefined || streams.isPending}>Добавить ковёр</button>
    </div>
    <LayoutEditor eventId={event.id} layout={event.multiviewLayout} refresh={refresh}
      items={event.venues.map(v => {
        const stream = streams.data?.find(s => s.id === v.streamId);
        // Публичный кадр доступен только во время турнира. До и после него возможно статичное превью.
        const hasFrame = stream?.isLive && event.startedAt && !event.endedAt;
        return {
          id: v.id, name: v.name || `Ковёр ${v.number}`, streamId: v.streamId, quad: v.quad,
          thumbnail: event.publishedAt && stream?.isPublic && (hasFrame || stream.hasPreview || stream.previewImagePath)
            ? `/api/v1/public/events/${event.id}/venues/${v.id}/thumbnail` : undefined,
        };
      })} />
    {streams.isPaused && <p role="status">Ждём подключения к сети…</p>}
    {streams.isError && <p className="text-sm text-studio-red" role="alert">Не удалось загрузить потоки. <button className="underline" onClick={() => void streams.refetch()}>Повторить</button></p>}
    {!event.venues.length && !editing && <p className="text-sm text-studio-muted">Добавьте хотя бы один ковёр, чтобы составить расписание.</p>}
    {event.venues.length > 0 && <ul className="studio-venue-list divide-y divide-studio-line">
      {event.venues.map((venue) => {
        const stream = streams.data?.find(({ id }) => id === venue.streamId);
        return <li key={venue.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 break-words">
            <h3 className="font-medium text-studio-title">Ковёр {venue.number}{venue.name ? ` · ${venue.name}` : ''}</h3>
            <p className="text-sm text-studio-muted">{venue.streamLocked ? 'Трансляция подключена · нет доступа' : venue.streamId
              ? [stream?.name || stream?.slug || 'Поток', venue.quad && `четверть ${venue.quad}`].filter(Boolean).join(' · ')
              : 'Без видео — только табло'}</p>
          </div>
          {stream && !venue.streamLocked && <span className="studio-venue-state" data-live={stream.isLive}>
            {stream.isLive ? 'В эфире' : 'Нет эфира'}
          </span>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} aria-label={`Изменить ковёр ${venue.number}`} onClick={() => setEditing(venue.id)} disabled={editing !== undefined || !!deleting || streams.isPending}>Изменить</button>
            {!venue.streamLocked && <button type="button" className={`${buttonClass} studio-remove`} aria-label={`Удалить ковёр ${venue.number}`} onClick={() => void remove(venue)} disabled={editing !== undefined || !!deleting}>Удалить</button>}
          </div>
        </li>;
      })}
    </ul>}
    <ErrorMessage error={error} />
    {editing && <VenueForm key={editing} eventId={event.id} venue={selected} streams={streams.data ?? []}
      nextNumber={(event.venues.at(-1)?.number ?? 0) + 1} cancel={() => setEditing(undefined)}
      saved={async () => { await refresh(); setEditing(undefined); }} />}
    <button type="button" className={primaryClass} onClick={next} disabled={!event.venues.length || editing !== undefined || !!deleting}>Далее к схваткам</button>
  </section>;
}
