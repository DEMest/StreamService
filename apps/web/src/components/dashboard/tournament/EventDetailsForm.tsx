'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, type FormEvent } from 'react';
import { EventPartnerForm } from './EventPartnerForm';
import { StudioAddressSearch } from './StudioAddressSearch';
import { ApiSchemas } from '@/lib/api';
import { ErrorMessage, Field, StudioImage, buttonClass, inputClass, optionalText, panelClass, primaryClass, studioEventsUrl } from './StudioFields';

const StudioMap = dynamic(() => import('./StudioMap'), { ssr: false, loading: () => <p role="status">Загружаем карту…</p> });
type EventDetails = ApiSchemas['StudioTournamentDto'];
type EventInput = ApiSchemas['StudioEventInputDto'];

const levels: Record<EventInput['level'], string> = {
  local: 'Местный', regional: 'Региональный', international: 'Международный',
};

export function EventDetailsForm({ event, save, refresh }: {
  event?: EventDetails; save: (input: EventInput) => Promise<void>; refresh?: () => Promise<unknown>;
}) {
  const [lat, setLat] = useState(String(event?.lat ?? ''));
  const [lng, setLng] = useState(String(event?.lng ?? ''));
  const [showMap, setShowMap] = useState(false);
  const [city, setCity] = useState(event?.city ?? '');
  const [address, setAddress] = useState(event?.address ?? '');
  const query = city.trim() && address.trim() ? `${city.trim()}, ${address.trim()}` : '';
  const [pointAddress, setPointAddress] = useState(query);
  const [focus, setFocus] = useState<[number, number]>();
  const [timeZone, setTimeZone] = useState(event?.timeZone ?? '');
  const [timeZones, setTimeZones] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const point: [number, number] | null = lat && lng && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180
    ? [Number(lat), Number(lng)] : null;
  const needsPointConfirmation = point !== null && pointAddress !== query;

  useEffect(() => {
    // У сервера и телефона могут отличаться и местное время, и список зон Intl.
    setTimeZone(current => current || Intl.DateTimeFormat().resolvedOptions().timeZone);
    setTimeZones(Intl.supportedValuesOf?.('timeZone') ?? []);
  }, []);

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (needsPointConfirmation) return;
    const data = new FormData(form.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      if (!point) throw new Error('Поставьте точку на карте или введите координаты');
      const level = text('level');
      if (level !== 'local' && level !== 'regional' && level !== 'international') throw new Error('Выберите уровень турнира');
      await save({
        title: text('title'), sport: text('sport'), level, startsOn: text('startsOn'), endsOn: text('endsOn'),
        timeZone: text('timeZone'), city: city.trim(), address: address.trim(), lat: point[0], lng: point[1],
        regionCode: optionalText(text('regionCode')),
      });
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${panelClass} space-y-5`}>
    <h2 className="text-xl font-semibold text-zinc-100">Событие</h2>
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field label="Название турнира"><input name="title" defaultValue={event?.title} maxLength={160} required className={inputClass} /></Field>
        <Field label="Вид спорта"><input name="sport" defaultValue={event?.sport} maxLength={100} required className={inputClass} /></Field>
        <Field label="Дата начала"><input type="date" name="startsOn" defaultValue={event?.startsOn} required className={inputClass} /></Field>
        <Field label="Дата окончания"><input type="date" name="endsOn" defaultValue={event?.endsOn} required className={inputClass} /></Field>
        <Field label="Часовой пояс места">
          <input name="timeZone" list="studio-time-zones" value={timeZone} onChange={e => setTimeZone(e.target.value)}
            maxLength={64} required className={inputClass} />
        </Field>
        <datalist id="studio-time-zones">{timeZones.map(zone => <option key={zone} value={zone} />)}</datalist>
        <Field label="Уровень"><select name="level" defaultValue={event?.level ?? 'local'} required className={inputClass}>
          {Object.entries(levels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
        <Field label="Город"><input name="city" value={city} onChange={e => setCity(e.target.value)} maxLength={100} required className={inputClass} /></Field>
        <Field label="Адрес"><input name="address" value={address} onChange={e => setAddress(e.target.value)} maxLength={200} required className={inputClass} /></Field>
        <Field label="Код региона (если известен)"><input name="regionCode" defaultValue={event?.regionCode ?? ''} maxLength={32} placeholder="RU-NVS" className={inputClass} /></Field>
      </fieldset>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-medium text-zinc-100">Точка на карте</legend>
        {/* Смена адреса размонтирует старый поиск вместе с его запросом и результатами. */}
        <StudioAddressSearch key={query} query={query} onPick={location => {
          setPointAddress(query);
          setLat(String(location[0]));
          setLng(String(location[1]));
          setFocus(location);
          setShowMap(true);
        }} />
        {needsPointConfirmation && <div className="space-y-2">
          <p role="status" className="text-sm text-amber-300">
            Адрес изменён. Перед сохранением выберите точку заново, введите координаты вручную или подтвердите прежнюю точку.
          </p>
          <button type="button" className={buttonClass} onClick={() => setPointAddress(query)}>
            Оставить прежнюю точку
          </button>
        </div>}
        <button type="button" aria-expanded={showMap} onClick={() => setShowMap(!showMap)} className={buttonClass}>
          {showMap ? 'Свернуть карту' : 'Выбрать точку на карте'}
        </button>
        {showMap && <>
          <p className="text-sm text-zinc-400">Нажмите на место проведения, чтобы перенести координаты в форму.</p>
          <StudioMap point={point} focus={focus} onPick={([latitude, longitude]) => {
            setPointAddress(query);
            setFocus(undefined);
            setLat(String(latitude));
            setLng(String(longitude));
          }} />
        </>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Широта"><input name="lat" type="number" step="any" min={-90} max={90} value={lat}
            onChange={e => { setPointAddress(query); setFocus(undefined); setLat(e.target.value); }} required className={inputClass} /></Field>
          <Field label="Долгота"><input name="lng" type="number" step="any" min={-180} max={180} value={lng}
            onChange={e => { setPointAddress(query); setFocus(undefined); setLng(e.target.value); }} required className={inputClass} /></Field>
        </div>
      </fieldset>
      <ErrorMessage error={error} />
      <button type="submit" className={primaryClass} disabled={busy || needsPointConfirmation}>
        {event ? 'Сохранить событие и продолжить' : 'Сохранить черновик'}
      </button>
    </form>
    {event && refresh && <EventPartnerForm event={event} refresh={refresh} />}
    {event && refresh && <div className="border-t border-zinc-800 pt-4">
      <StudioImage label="Афиша по желанию" url={event.posterUrl} path={`${studioEventsUrl}/${event.id}/poster`} onSaved={refresh} />
    </div>}
  </section>;
}
