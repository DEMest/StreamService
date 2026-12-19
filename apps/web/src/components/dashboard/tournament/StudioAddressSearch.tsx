'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { buttonClass } from './StudioFields';

type Place = ApiSchemas['StudioGeocodeResultDto'];

export function StudioAddressSearch({ query, eventId, onPick }: {
  query: string; eventId?: string; onPick: (point: [number, number]) => void;
}) {
  const pending = useRef<AbortController>();
  const [loading, setLoading] = useState(false);
  const [places, setPlaces] = useState<Place[]>();
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function search() {
    if (!query || loading) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setPlaces(undefined);
    try {
      const params = new URLSearchParams({ q: query });
      if (eventId) params.set('eventId', eventId);
      const results = await api.get<Place[]>(`/v1/org/geo/geocode?${params}`, { signal: controller.signal });
      if (!controller.signal.aborted) setPlaces(results);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof ApiRequestError && reason.status === 429
        ? 'Слишком много запросов. Повторите поиск через минуту.'
        : 'Поиск адресов недоступен. Выберите точку на карте или введите координаты вручную.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <div className="space-y-2 text-sm text-studio-label">
    <button type="button" className={buttonClass} disabled={!query || loading} onClick={search}>
      Найти по адресу
    </button>
    {!query && <p className="text-studio-muted">Для поиска заполните город и адрес.</p>}
    {loading && <p role="status">Ищем площадку…</p>}
    {error && <p role="alert" className="text-studio-red">{error}</p>}
    {places?.length === 0 && <p role="status">Ничего не найдено. Уточните адрес или поставьте точку вручную.</p>}
    {!!places?.length && <>
      <p role="status">Выберите место, чтобы перенести точку на карту.</p>
      <ul className="divide-y divide-studio-control rounded-lg border border-studio-control">
        {places.map(({ label, lat, lng }, index) => <li key={index}>
          <button type="button" className="min-h-11 w-full break-words rounded-lg px-3 py-2 text-left hover:bg-studio-soft"
            onClick={() => { setPlaces(undefined); onPick([lat, lng]); }}>
            {label}
          </button>
        </li>)}
      </ul>
      <a className="inline-block text-xs text-studio-muted underline" href="https://www.openstreetmap.org/copyright"
        target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
    </>}
  </div>;
}
