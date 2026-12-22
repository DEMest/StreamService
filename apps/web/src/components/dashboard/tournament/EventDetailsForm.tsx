'use client';

import dynamic from 'next/dynamic';
import { Icon } from '@/components/afisha/Icon';
import { TournamentArtwork } from './TournamentArtwork';
import { useEffect, useState, type FormEvent } from 'react';
import { CatalogLinkPicker, fillEmpty, linkChange } from './CatalogLinkPicker';
import { EventPartnerForm } from './EventPartnerForm';
import { StudioAddressSearch } from './StudioAddressSearch';
import { ApiSchemas } from '@/lib/api';
import { ErrorMessage, Field, StudioImage, buttonClass, inputClass, optionalText, panelClass, primaryClass, studioEventsUrl } from './StudioFields';

const StudioMap = dynamic(() => import('./StudioMap'), { ssr: false, loading: () => <p role="status">Загружаем карту…</p> });
type EventDetails = ApiSchemas['StudioTournamentDto'];
type EventInput = ApiSchemas['StudioEventInputDto'];

const levels: Record<NonNullable<EventInput['level']>, string> = {
  local: 'Местный', regional: 'Региональный', international: 'Международный',
};

export function EventDetailsForm({ event, save, refresh, onEdit, onPartnerDirtyChange }: {
  event?: EventDetails; save: (input: EventInput) => Promise<void>; refresh?: () => Promise<unknown>; onEdit?: () => void;
  onPartnerDirtyChange?: (dirty: boolean) => void;
}) {
  const [poster, setPoster] = useState({
    title: event?.title ?? '', sport: event?.sport ?? '', discipline: event?.discipline ?? '',
  });
  function updatePoster(form: HTMLFormElement) {
    const value = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    setPoster({ title: value('title'), sport: value('sport'), discipline: value('discipline') });
  }
  const [range, setRange] = useState(!!event && !event.datesPending && event.startsOn !== event.endsOn);
  const [suggestedEnd, setSuggestedEnd] = useState<string>();
  const [lat, setLat] = useState(String(event?.lat ?? ''));
  const [lng, setLng] = useState(String(event?.lng ?? ''));
  const [showMap, setShowMap] = useState(false);
  const [city, setCity] = useState(event?.city ?? '');
  const [address, setAddress] = useState(event?.address ?? '');
  const query = city.trim() && address.trim() ? `${city.trim()}, ${address.trim()}` : '';
  // Для поиска нужны оба поля, но уже одно изменённое поле может сделать точку неверной.
  const addressKey = JSON.stringify([city.trim(), address.trim()]);
  const [pointAddress, setPointAddress] = useState(addressKey);
  const [focus, setFocus] = useState<[number, number]>();
  const [timeZone, setTimeZone] = useState(event?.timeZone ?? '');
  const [zoneEdited, setZoneEdited] = useState(false);
  const [timeZones, setTimeZones] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const point: [number, number] | null = lat && lng && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180
    ? [Number(lat), Number(lng)] : null;
  const needsPointConfirmation = point !== null && pointAddress !== addressKey;

  useEffect(() => {
    // У сервера и телефона могут отличаться и местное время, и список зон Intl.
    setTimeZone(current => current || Intl.DateTimeFormat().resolvedOptions().timeZone);
    setTimeZones(Intl.supportedValuesOf?.('timeZone') ?? []);
  }, []);

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (busy || needsPointConfirmation) return;
    const data = new FormData(form.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      if ((lat || lng) && !point) throw new Error('Укажите широту и долготу вместе или уберите точку');
      const level = optionalText(text('level'));
      if (level !== null && level !== 'local' && level !== 'regional' && level !== 'international') throw new Error('Проверьте уровень турнира');
      const startsOn = optionalText(text('startsOn'));
      const endsOn = range ? optionalText(text('endsOn')) : null;
      if (endsOn && !startsOn) throw new Error('Укажите дату начала или уберите дату окончания');
      if (endsOn && startsOn && endsOn < startsOn) throw new Error('Дата окончания раньше даты начала');
      const plannedStartTime = optionalText(text('plannedStartTime'));
      const plannedEndTime = optionalText(text('plannedEndTime'));
      const zone = optionalText(text('timeZone'));
      if ((plannedStartTime || plannedEndTime) && !zone) throw new Error('Для времени турнира укажите часовой пояс');
      await save({
        ...linkChange(data, 'catalogRef'),
        discipline: optionalText(text('discipline')), ageGroup: optionalText(text('ageGroup')),
        title: optionalText(text('title')), sport: optionalText(text('sport')), level, startsOn, endsOn,
        plannedStartTime, plannedEndTime, timeZone: zone, city: optionalText(city), address: optionalText(address),
        lat: point?.[0] ?? null, lng: point?.[1] ?? null, regionCode: optionalText(text('regionCode')),
      });
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${panelClass} studio-event-details space-y-5`}>
    <h2 className="sr-only">Событие</h2>
    <form aria-label="Данные турнира" onSubmit={submit} onChange={onEdit} className="studio-event-form space-y-4"
      onInput={e => {
        if (e.target instanceof HTMLInputElement && ['title', 'sport', 'discipline'].includes(e.target.name)) {
          updatePoster(e.currentTarget);
        }
      }}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <fieldset disabled={busy} aria-label="О турнире" className="studio-event-group">
          <h3>О турнире</h3>
          <CatalogLinkPicker name="catalogRef" kind="event" initial={event?.catalogRef} onEdit={onEdit} prefill={(form, item) => {
            if (!('title' in item)) return;
            const info = item.catalog;
            fillEmpty(form, 'title', item.title);
            fillEmpty(form, 'sport', item.sport);
            fillEmpty(form, 'level', item.level);
            fillEmpty(form, 'discipline', info?.disciplines.join(', '));
            fillEmpty(form, 'ageGroup', info?.ageGroups.join(', '));
            if (!city.trim() && item.city) setCity(item.city.slice(0, 100));
            if (!city.trim() || city === item.city) fillEmpty(form, 'regionCode', info?.countryCode);
            if (!item.datesPending && fillEmpty(form, 'startsOn', item.startsOn) && item.endsOn !== item.startsOn) {
              if (range) fillEmpty(form, 'endsOn', item.endsOn);
              else { setSuggestedEnd(item.endsOn); setRange(true); }
            }
            if (!event?.timeZone && !zoneEdited && item.timeZone) setTimeZone(item.timeZone);
            updatePoster(form);
          }} />
          <Field label="Название турнира"><input name="title" defaultValue={event?.title} required={!!event?.publishedAt} maxLength={160} className={inputClass} /></Field>
          <Field label="Вид спорта"><input name="sport" defaultValue={event?.sport} maxLength={100} className={inputClass} /></Field>
          <Field label="Дисциплина"><input name="discipline" defaultValue={event?.discipline} maxLength={80}
            placeholder="Вольная борьба" className={inputClass} /></Field>
          <Field label="Возрастная категория"><input name="ageGroup" defaultValue={event?.ageGroup} maxLength={40}
            placeholder="U17" className={inputClass} /></Field>
        </fieldset>
        <fieldset disabled={busy} aria-label="Дата и время" className="studio-event-group">
          <h3>Дата и время</h3>
          <Field label={range ? 'Дата начала' : 'Дата турнира'}>
            <input type="date" name="startsOn" defaultValue={event?.datesPending ? '' : event?.startsOn} className={inputClass} />
          </Field>
          {range && <Field label="Дата окончания">
            <input type="date" name="endsOn" defaultValue={suggestedEnd ?? (event?.datesPending ? '' : event?.endsOn)} className={inputClass} />
          </Field>}
          <button type="button" className={`${buttonClass} self-end justify-self-start${range ? ' sm:col-span-2' : ''}`}
            aria-expanded={range} onClick={() => { setRange(!range); onEdit?.(); }}>
            {range ? 'Убрать дату окончания' : 'Добавить дату окончания'}
          </button>
          <Field label="Время начала">
            <input type="time" name="plannedStartTime" defaultValue={event?.plannedStartTime ?? ''} className={inputClass} />
          </Field>
          <Field label="Время окончания">
            <input type="time" name="plannedEndTime" defaultValue={event?.plannedEndTime ?? ''} className={inputClass} />
          </Field>
          <p className="text-sm text-studio-muted sm:col-span-2">Дату и время можно пропустить. Время ориентировочное.
            Например, при выборе 14:00–18:00 турнир не остановится сам в 18:00.</p>
        </fieldset>
        <fieldset disabled={busy} aria-label="Место проведения" className="studio-event-group">
          <h3>Место проведения</h3>
          <Field label="Часовой пояс места">
            <input name="timeZone" list="studio-time-zones" value={timeZone} onChange={e => { setZoneEdited(true); setTimeZone(e.target.value); }}
              maxLength={64} className={inputClass} />
          </Field>
          <datalist id="studio-time-zones">{timeZones.map(zone => <option key={zone} value={zone} />)}</datalist>
          <Field label="Уровень"><select name="level" defaultValue={event?.level ?? ''} className={inputClass}>
            <option value="">Не указан</option>
            {Object.entries(levels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></Field>
          <Field label="Город"><input name="city" value={city} onChange={e => setCity(e.target.value)} maxLength={100} className={inputClass} /></Field>
          <Field label="Адрес"><input name="address" value={address} onChange={e => setAddress(e.target.value)} maxLength={200} className={inputClass} /></Field>
          <Field label="Код страны или региона (если известен)"><input name="regionCode" defaultValue={event?.regionCode ?? ''} maxLength={32} placeholder="RU-NVS" className={inputClass} /></Field>
        </fieldset>
      </div>
      <fieldset disabled={busy} className="studio-map-settings min-w-0 space-y-3">
        <legend className="mb-2 text-sm font-medium text-studio-title">Точка на карте · по желанию</legend>
        {/* Смена адреса размонтирует старый поиск вместе с его запросом и результатами. */}
        <StudioAddressSearch key={query} eventId={event?.delegated ? event.id : undefined} query={query} onPick={location => {
          onEdit?.();
          setPointAddress(addressKey);
          setLat(String(location[0]));
          setLng(String(location[1]));
          setFocus(location);
          setShowMap(true);
        }} />
        {needsPointConfirmation && <div className="space-y-2">
          <p role="status" className="text-sm text-studio-warning">
            Адрес изменён. Выберите точку заново, подтвердите прежнюю точку или уберите её.
          </p>
          <button type="button" className={buttonClass} onClick={() => setPointAddress(addressKey)}>
            Оставить прежнюю точку
          </button>
        </div>}
        <button type="button" aria-expanded={showMap} onClick={() => setShowMap(!showMap)} className={buttonClass}>
          {showMap ? 'Свернуть карту' : 'Выбрать точку на карте'}
        </button>
        {showMap && <>
          <p className="text-sm text-studio-muted">Нажмите на место проведения, чтобы перенести координаты в форму.</p>
          <StudioMap point={point} focus={focus} onPick={([latitude, longitude]) => {
            onEdit?.();
            setPointAddress(addressKey);
            setFocus(undefined);
            setLat(String(latitude));
            setLng(String(longitude));
          }} />
        </>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Широта"><input name="lat" type="number" step="any" min={-90} max={90} value={lat}
            onChange={e => { setPointAddress(addressKey); setFocus(undefined); setLat(e.target.value); }} className={inputClass} /></Field>
          <Field label="Долгота"><input name="lng" type="number" step="any" min={-180} max={180} value={lng}
            onChange={e => { setPointAddress(addressKey); setFocus(undefined); setLng(e.target.value); }} className={inputClass} /></Field>
        </div>
        {(lat || lng) && <button type="button" className={buttonClass} onClick={() => {
          onEdit?.();
          setLat('');
          setLng('');
          setFocus(undefined);
        }}>Убрать точку</button>}
      </fieldset>
      <ErrorMessage error={error} />
      <button type="submit" className={primaryClass} disabled={busy || needsPointConfirmation}>
        {event ? 'Сохранить событие и продолжить' : 'Сохранить черновик'}
      </button>
    </form>
    <aside className="studio-art-options">
      <section id="poster" className="studio-poster">
        <h3>Афиша</h3>
        {event && refresh ? <StudioImage label="Обложка" url={event.posterUrl}
          path={studioEventsUrl + '/' + event.id + '/poster'} onSaved={refresh}
          preview={url => <TournamentArtwork {...poster} posterUrl={url} />} /> : <>
          <TournamentArtwork {...poster} />
          <p className="text-studio-muted">Загрузить обложку можно после сохранения черновика.</p>
        </>}
        <a target="_blank" rel="noopener noreferrer" href="/more?tab=covers" className={buttonClass}>
          Создать обложку <Icon name="arrow" size={17} />
        </a>
      </section>
      {event && refresh && <EventPartnerForm event={event} refresh={refresh} onDirtyChange={onPartnerDirtyChange} />}
    </aside>
  </section>;
}
