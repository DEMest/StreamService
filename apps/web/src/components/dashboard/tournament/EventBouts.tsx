'use client';

import { useStudioConfirm } from '../StudioConfirm';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { secretaryUrl } from '@/lib/sections';
import { basicDeskUrl, cornerLabel } from '../secretary/secretary';
import { CatalogLinkPicker, fillEmpty, linkChange } from './CatalogLinkPicker';
import { BoutHighlights } from './BoutHighlights';
import { premiereHint } from './premiere';
import { boutTemplate, parseBoutTable } from './bout-import';
import { buttonClass, ErrorMessage, Field, ScheduleHeading, inputClass, optionalText, panelClass, primaryClass, StudioImage, studioEventsUrl } from './StudioFields';

type StudioEvent = ApiSchemas['StudioTournamentDto'];
type Bout = ApiSchemas['StudioScheduledBoutDto'];
type Athlete = ApiSchemas['StudioAthleteDto'];
type AthleteInput = ApiSchemas['StudioAthleteInputDto'];
const athleteUrl = `${studioEventsUrl}/athletes`;

function AthleteFields({ athlete, prefix, label }: { athlete?: Athlete | null; prefix: string; label?: string | null }) {
  const surname = label && !/^№? *\d+$/.test(label) ? label : undefined;
  const profile = prefix === 'profile';
  const canLink = profile || !athlete;
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    {canLink && <CatalogLinkPicker key={athlete?.catalogRef} name={`${prefix}Ref`} initial={athlete?.catalogRef}
      kind="athlete" prefill={(form, item) => {
        if (!('lastName' in item)) return;
        fillEmpty(form, `${prefix}First`, item.firstName);
        fillEmpty(form, `${prefix}Last`, item.lastName);
        fillEmpty(form, `${prefix}Country`, item.countryCode);
      }} />}
    <Field label="Фамилия"><input name={`${prefix}Last`} defaultValue={athlete?.lastName ?? surname} maxLength={100} required className={inputClass} /></Field>
    <Field label="Имя"><input name={`${prefix}First`} defaultValue={athlete?.firstName} maxLength={100} required className={inputClass} /></Field>
    <Field label="Школа"><input name={`${prefix}School`} defaultValue={athlete?.school ?? ''} maxLength={100} className={inputClass} /></Field>
    <Field label="Год рождения"><input name={`${prefix}Year`} type="number" min={1900} max={2100} defaultValue={athlete?.birthYear ?? ''} className={inputClass} /></Field>
    {canLink ? <Field label="Код страны"><input name={`${prefix}Country`} defaultValue={athlete?.countryCode ?? ''}
      maxLength={2} pattern="[a-zA-Z]{2}" placeholder="RU" className={inputClass} /></Field>
      : <p className="text-sm text-studio-muted sm:col-span-2">Страну и международную привязку можно изменить в профиле ниже.</p>}
  </div>;
}

function athleteInput(data: FormData, prefix: string): AthleteInput {
  const birthYear = data.get(`${prefix}Year`);
  const country = data.get(`${prefix}Country`);
  return {
    ...linkChange(data, `${prefix}Ref`),
    ...(country != null && { countryCode: optionalText(String(country).toUpperCase()) }),
    lastName: String(data.get(`${prefix}Last`)).trim(), firstName: String(data.get(`${prefix}First`)).trim(),
    school: optionalText(String(data.get(`${prefix}School`))), birthYear: birthYear ? Number(birthYear) : null,
  };
}

function AthleteProfile({ athlete, eventId, refresh }: { athlete: Athlete; eventId?: string; refresh: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const path = `${athleteUrl}/${athlete.id}`;
  const query = eventId ? `?eventId=${encodeURIComponent(eventId)}` : '';
  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const input = athleteInput(new FormData(form.currentTarget), 'profile');
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      await api.patch(path + query, input);
      await refresh();
      setSaved(true);
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <details className="rounded-lg border border-studio-line p-3">
    <summary className="cursor-pointer break-words text-sm text-studio-body">Профиль · {athlete.lastName} {athlete.firstName}</summary>
    <div className="mt-4 space-y-4">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-studio-muted">Изменения профиля отображаются во всех схватках спортсмена.</p>
        <fieldset disabled={busy} className="min-w-0"><AthleteFields athlete={athlete} prefix="profile" /></fieldset>
        <button type="submit" className={buttonClass} disabled={busy}>Сохранить профиль</button>
        {saved && <p role="status" className="text-sm text-studio-success">Профиль сохранён</p>}
        <ErrorMessage error={error} />
      </form>
      <StudioImage label="Фото спортсмена" url={athlete.photoUrl} path={`${path}/photo${query}`} onSaved={refresh} />
    </div>
  </details>;
}

function athleteRevision({ id, lastName, firstName, school, birthYear, countryCode, catalogRef }: Athlete) {
  return JSON.stringify([id, lastName, firstName, school, birthYear, countryCode, catalogRef]);
}

function BoutForm({ event, bout, saved, refresh, cancel }: {
  event: StudioEvent; bout?: Bout; saved: (id: string) => Promise<unknown>; refresh: () => Promise<unknown>; cancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const path = `${studioEventsUrl}/${event.id}/bouts`;
  const venueFixed = bout && bout.status !== 'waiting';

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (busy) return;
    const fields = new FormData(form.currentTarget);
    setBusy(true);
    setError(null);
    const input: ApiSchemas['StudioBoutInputDto'] = {
      venueId: venueFixed ? bout.venueId : String(fields.get('venueId')),
      localTime: optionalText(String(fields.get('localTime'))), weightClass: optionalText(String(fields.get('weightClass'))),
      red: { athlete: athleteInput(fields, 'red') }, blue: { athlete: athleteInput(fields, 'blue') },
    };
    try {
      const result = bout
        ? await api.patch<ApiSchemas['StudioSavedDto']>(`${path}/${bout.id}`, input)
        : await api.post<ApiSchemas['StudioSavedDto']>(path, input);
      await saved(result.id);
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <div className="studio-schedule-form space-y-4 rounded-lg border border-studio-line bg-studio-soft p-4">
    <form aria-label={bout ? 'Редактирование схватки' : 'Новая схватка'} onSubmit={submit} className="space-y-4">
      <ScheduleHeading>{bout ? 'Редактирование схватки' : 'Новая схватка'}</ScheduleHeading>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field label="Ковёр"><select name="venueId" defaultValue={bout?.venueId} disabled={!!venueFixed} className={inputClass} required>
          {event.venues.map((venue) => <option key={venue.id} value={venue.id}>Ковёр {venue.number}{venue.name ? ` · ${venue.name}` : ''}</option>)}
        </select></Field>
        <Field label={`Время по расписанию · ${event.timeZone ?? 'UTC'}`}>
          <input type="datetime-local" name="localTime" defaultValue={bout?.localTime ?? ''} className={inputClass} />
        </Field>
        <Field label="Весовая категория"><input name="weightClass" maxLength={100} defaultValue={bout?.weightClass ?? ''} className={inputClass} /></Field>
      </fieldset>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div role="group" aria-label="Красный угол" className="studio-corner space-y-2 border-l-2 border-rose-900 pl-3">
          <h4 className="text-sm font-medium text-studio-red">Красный угол{bout?.redLabel && ' · ' + bout.redLabel}</h4>
          <AthleteFields key={bout?.red ? athleteRevision(bout.red) : 'red'} athlete={bout?.red} prefix="red" label={bout?.redLabel} />
        </div>
        <div role="group" aria-label="Синий угол" className="studio-corner space-y-2 border-l-2 border-sky-900 pl-3">
          <h4 className="text-sm font-medium text-studio-blue">Синий угол{bout?.blueLabel && ' · ' + bout.blueLabel}</h4>
          <AthleteFields key={bout?.blue ? athleteRevision(bout.blue) : 'blue'} athlete={bout?.blue} prefix="blue" label={bout?.blueLabel} />
        </div>
      </fieldset>
      <ErrorMessage error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={busy}>Сохранить схватку</button>
        <button type="button" className={buttonClass} onClick={cancel} disabled={busy}>{bout ? 'Закрыть' : 'Отмена'}</button>
      </div>
    </form>
    {bout && <div className="grid gap-3 sm:grid-cols-2">
      {bout.red && <AthleteProfile eventId={event.delegated ? event.id : undefined} key={bout.red.id} athlete={bout.red} refresh={refresh} />}
      {bout.blue && <AthleteProfile eventId={event.delegated ? event.id : undefined} key={bout.blue.id} athlete={bout.blue} refresh={refresh} />}
    </div>}
  </div>;
}

function ImportForm({ event, refresh }: { event: StudioEvent; refresh: () => Promise<unknown> }) {
  const [text, setText] = useState('');
  const [importId, setImportId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [imported, setImported] = useState(0);

  function change(value: string) {
    setText(value);
    setImportId(undefined);
    setImported(0);
    setError(null);
  }

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const bouts = parseBoutTable(text, event.venues);
      const id = importId ?? crypto.randomUUID();
      setImportId(id);
      const body = { importId: id, bouts };
      if (new Blob([JSON.stringify(body)]).size > 100 * 1024) throw new Error('Таблица слишком велика. Разделите её на несколько загрузок.');
      const { count } = await api.post<ApiSchemas['StudioImportedDto']>(`${studioEventsUrl}/${event.id}/bouts/import`, body);
      change('');
      setImported(count);
      await refresh();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob(['\uFEFF', boutTemplate, '\r\n'], { type: 'text/tab-separated-values;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.download = 'расписание-схваток.tsv';
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <details className="studio-import rounded-lg border border-studio-line p-4">
    <summary className="cursor-pointer font-medium text-studio-title">Импорт из таблицы</summary>
    <form onSubmit={submit} className="mt-3 space-y-3">
      <p className="text-sm text-studio-muted">Заполните до 100 строк по шаблону и вставьте их вместе с заголовком или загрузите TSV в UTF-8. Укажите номер ковра и местное время в формате ГГГГ-ММ-ДД ЧЧ:ММ. Для очереди без времени оставьте ячейку пустой.</p>
      <button type="button" className={buttonClass} onClick={download}>Скачать шаблон TSV</button>
      <Field label="Файл расписания"><input type="file" accept=".tsv,.txt,text/tab-separated-values" className={inputClass}
        disabled={busy} onChange={async (selection) => {
          const file = selection.target.files?.[0];
          selection.target.value = '';
          if (!file) return;
          try {
            if (file.size > 256_000) throw new Error('Файл должен быть не больше 256 КБ');
            change(await file.text());
          } catch (reason) {
            setError(reason);
          }
        }} /></Field>
      <Field label="Таблица с заголовком"><textarea rows={5} value={text} disabled={busy} required maxLength={256_000} className={`${inputClass} font-mono`}
        onChange={(e) => change(e.target.value)} /></Field>
      <ErrorMessage error={error} />
      {imported > 0 && <p role="status" className="text-sm text-studio-success">Добавлено схваток: {imported}</p>}
      <button type="submit" className={primaryClass} disabled={busy || !text.trim()}>{busy ? 'Импортируем…' : 'Импортировать схватки'}</button>
    </form>
  </details>;
}

const athleteName = (athlete: Athlete | null) => athlete ? `${athlete.lastName} ${athlete.firstName}` : 'Участник не указан';
const arenaRoundName = { semifinal: 'Полуфинал', bronze: 'За бронзу', final: 'Финал' };

function EmptySchedule({ event }: { event: StudioEvent }) {
  if (event.endedAt) return <p className="text-sm text-studio-muted">Схваток нет.</p>;
  if (!event.secretaryEnabled) return <p className="text-sm text-studio-label">
    Добавьте схватки вручную или из таблицы. Чтобы вести турнир по борьбе без расписания,{' '}
    <Link href={secretaryUrl(event.id)} className="underline">включите профиль борьбы в разделе «Секретарь»</Link>.
  </p>;
  return <div className="space-y-3 rounded-lg border border-studio-control p-4 text-sm text-studio-label">
    <h3 className="font-semibold text-studio-title">Турнир без расписания</h3>
    <p>{!event.publishedAt && 'Можно опубликовать турнир без списка схваток. '}
      Секретарь сможет начать схватку на ковре и вписать имена или номера участников позже.
    </p>
    {event.publishedAt && (event.startedAt
      ? <Link className={primaryClass} href={secretaryUrl(event.id)}>Открыть пульт «Секретарь»</Link>
      : <Link className={primaryClass} href={basicDeskUrl(event.id)}>К запуску турнира</Link>)}
  </div>;
}

export function EventBouts({ event, refresh }: { event: StudioEvent; refresh: () => Promise<unknown> }) {
  const confirm = useStudioConfirm();
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [publishError, setPublishError] = useState<unknown>();
  const [publishing, setPublishing] = useState(false);
  const path = `${studioEventsUrl}/${event.id}`;
  const selected = event.bouts.find(({ id }) => editing === id);
  const hint = premiereHint(event);

  async function remove(bout: Bout) {
    if (!await confirm('Удалить схватку из расписания?', 'Удалить')) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(`${path}/bouts/${bout.id}`);
      await refresh();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (publishing || hint || busy || editing) return;
    setPublishing(true);
    setPublishError(null);
    try {
      await api.post(`${path}/publish`);
      await refresh();
    } catch (reason) {
      setPublishError(reason);
    } finally {
      setPublishing(false);
    }
  }

  return <section className={`${panelClass} studio-schedule space-y-4`}>
    {!event.publishedAt && <div className="space-y-2 border-b border-studio-line pb-4">
      <p className="text-sm text-studio-label">{hint || 'После публикации зрители увидят турнир. Запустить его можно будет отдельно.'}</p>
      <button type="button" className={primaryClass} disabled={!!hint || publishing || !!editing || busy} onClick={() => void publish()}>
        {publishing ? 'Публикуем…' : 'Опубликовать премьеру'}
      </button>
      <ErrorMessage error={publishError} />
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold text-studio-title">Схватки <span className="studio-count">{event.bouts.length}</span></h2>
      <button type="button" className={primaryClass} onClick={() => setEditing('new')} disabled={editing !== undefined || busy}>Добавить вручную</button>
    </div>
    {editing && <BoutForm key={editing} event={event} bout={selected} refresh={refresh} cancel={() => setEditing(undefined)}
      saved={async (id) => { await refresh(); setEditing(id); }} />}
    {!event.bouts.length && !editing && <EmptySchedule event={event} />}
    {!editing && <ImportForm event={event} refresh={refresh} />}
    {event.venues.map((venue) => {
      const bouts = event.bouts.filter(({ venueId }) => venueId === venue.id);
      if (!bouts.length) return null;
      return <div key={venue.id} className="studio-venue-bouts space-y-1">
        <h3 className="text-sm font-semibold text-studio-label">Ковёр {venue.number}{venue.name ? ` · ${venue.name}` : ''}</h3>
        <ul className="divide-y divide-studio-line">
          {bouts.map((bout) => <li key={bout.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 break-words">
              {bout.pendingArenaRound && <p className="text-sm text-studio-label">
                {arenaRoundName[bout.pendingArenaRound]} · Ждём участников из Arena
              </p>}
              <p className="text-studio-title">{bout.quickStart
                ? `${bout.redLabel || cornerLabel.red} — ${bout.blueLabel || cornerLabel.blue}`
                : <>
                  <span className="text-studio-blue">Синий</span> {bout.blueLabel || athleteName(bout.blue)}
                  {' · '}<span className="text-studio-red">Красный</span> {bout.redLabel || athleteName(bout.red)}
                </>}</p>
              {!bout.quickStart && (bout.redLabel || bout.blueLabel) && <p className="text-sm text-studio-warning">
                Уточните имена до публикации.
              </p>}
              <p className="text-sm text-studio-muted">
                {[bout.sequence && `№ ${bout.sequence}`, bout.localTime?.replace('T', ' '), bout.weightClass, BOUT_STATUS_LABELS[bout.status]].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {bout.quickStart
                ? <Link className={buttonClass} href={secretaryUrl(event.id)}>На пульт «Секретарь»</Link>
                : !bout.pendingArenaRound && <button type="button" className={buttonClass}
                  aria-label={`Изменить схватку ${bout.sequence ?? ''} на ковре ${venue.number}`}
                  onClick={() => setEditing(bout.id)} disabled={editing !== undefined || busy}>Изменить</button>}
              {!bout.quickStart && bout.status === 'waiting' && <button type="button" className={`${buttonClass} studio-remove`}
                aria-label={`Удалить схватку ${bout.sequence ?? ''} на ковре ${venue.number}`} disabled={editing !== undefined || busy}
                onClick={() => void remove(bout)}>Удалить</button>}
            </div>
            {bout.status === 'finished' && <BoutHighlights eventId={event.id} boutId={bout.id} timeZone={event.timeZone} />}
          </li>)}
        </ul>
      </div>;
    })}
    <ErrorMessage error={error} />
  </section>;
}
