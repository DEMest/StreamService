'use client';

import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListBullets, NavigationArrow } from '@phosphor-icons/react';
import { divIcon, layerGroup, map, marker, tileLayer, type Map as LeafletMap } from 'leaflet';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { levels } from '@/lib/tournament';
import { lastRegion, levelColors, mapBounds, region, saveRegion } from './map-region';

type MapData = ApiSchemas['EventMapDto'];

function showRussia(instance: LeafletMap) {
  instance.fitBounds([[41, 19], [82, 191]], { animate: false });
}

function markers(instance: LeafletMap, data: MapData, onSelect: (id: string) => void) {
  const layer = layerGroup().addTo(instance);
  const center = instance.getCenter().lng;
  for (const point of [...data.clusters, ...data.points]) {
    const lng = point.lng + 360 * Math.round((center - point.lng) / 360);
    const icon = document.createElement('span');
    let title: string;
    let click: () => void;
    if ('count' in point) {
      icon.className = `grid size-10 place-items-center rounded-full border-2 border-white
        bg-zinc-900 text-sm font-bold text-white shadow-lg`;
      icon.textContent = String(point.count);
      title = `Приблизить группу турниров (${point.count})`;
      click = () => instance.setView([point.lat, lng], Math.min(instance.getZoom() + 3, 18));
    } else {
      const live = point.status === 'live';
      icon.className = `block m-2.5 size-5 rounded-full border-2 border-white shadow-lg
        ${levelColors[point.level] ?? levelColors.local}
        ${live ? 'ring-4 ring-emerald-500 ring-offset-2 ring-offset-white' : ''}`;
      title = `${point.title} · ${levels[point.level] ?? levels.local}${live ? ' · Идёт сейчас' : ''}`;
      click = () => onSelect(point.id);
    }
    const pin = marker([point.lat, lng], {
      title, icon: divIcon({ html: icon, className: 'grid place-items-center', iconSize: [40, 40] }),
    }).on('click', click).on('keydown', event => {
      if (event.originalEvent.key === 'Enter' || event.originalEvent.key === ' ') {
        event.originalEvent.preventDefault();
        click();
      }
    }).addTo(layer);
    pin.getElement()?.setAttribute('aria-label', title);
  }
  return () => { layer.remove(); };
}

export default function MapCanvas({ filters, onSelect }: {
  filters: string; onSelect: (id?: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const current = useRef<LeafletMap>();
  const [view, setView] = useState('');
  const [tileError, setTileError] = useState(false);
  const [geo, setGeo] = useState<'idle' | 'pending' | 'unavailable'>('idle');
  const request = useRef(0);

  const locate = useCallback(() => {
    const item = ++request.current;
    if (!navigator.geolocation) return setGeo('unavailable');
    setGeo('pending');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (item !== request.current) return;
      const { lat, lng, zoom } = region(coords.latitude, coords.longitude);
      current.current?.setView([lat, lng], zoom, { animate: false });
      setGeo('idle');
    }, () => {
      if (item === request.current) setGeo('unavailable');
    }, { timeout: 8000, maximumAge: 300000 });
  }, []);

  useEffect(() => {
    if (!element.current) return;
    const instance = map(element.current, { minZoom: 1, maxZoom: 19, zoomSnap: 0.25 });
    current.current = instance;
    const saved = lastRegion();
    if (saved) instance.setView([saved.lat, saved.lng], saved.zoom);
    else showRussia(instance);
    tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).on('tileerror', () => setTileError(true)).on('tileload', () => setTileError(false)).addTo(instance);

    const update = () => {
      const zoom = instance.getZoom();
      const { lat, lng } = instance.getCenter();
      setView(`bbox=${mapBounds(instance.getBounds())}&zoom=${Math.floor(zoom)}`);
      saveRegion(lat, lng, zoom);
    };
    update();
    instance.on('moveend', update);
    // Карточка и клавиатура меняют высоту карты. Оставляем регион по центру.
    const resize = new ResizeObserver(() => instance.invalidateSize({ debounceMoveend: true }));
    resize.observe(element.current);
    const initialRequest = request.current;
    navigator.permissions?.query?.({ name: 'geolocation' }).then(permission => {
      if (permission.state === 'granted' && initialRequest === request.current) locate();
    }).catch(() => {});
    instance.on('dragstart zoomstart', () => { request.current++; setGeo('idle'); });
    return () => {
      request.current++;
      resize.disconnect();
      // Leaflet может доставить отложенный moveend от invalidateSize уже после remove().
      instance.off('moveend', update);
      instance.remove();
      current.current = undefined;
    };
  }, [locate]);

  const query = useQuery({
    queryKey: ['public-event-map', view, filters],
    queryFn: ({ signal }) => api.get<MapData>(`/v1/public/map/events?${view}${filters ? `&${filters}` : ''}`, { signal }),
    enabled: !!view,
    retry: retryRateLimitedRead,
    refetchInterval: 30_000,
  });
  const points = query.data?.points;
  useEffect(() => {
    if (!current.current || !query.data) return;
    return markers(current.current, query.data, onSelect);
  }, [query.data, onSelect]);

  const empty = points?.length === 0 && !query.data?.clusters.length;
  const note = query.isError ? 'Не удалось загрузить турниры.' : query.isPending ? 'Ищем турниры…'
    : query.data.truncated ? 'Приблизьте карту или сузьте фильтры.'
    : empty ? 'В этой области турниров нет.' : null;

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={element} aria-label="Турниры на карте" className="isolate size-full" />
      <div className="absolute right-2 top-2 flex gap-1">
        {!!points?.length && <label title="Турниры в видимой области"
          className="relative grid size-11 place-items-center rounded-xl bg-zinc-950/90 text-white focus-within:ring-2">
          <ListBullets size={20} aria-hidden />
          <select aria-label="Турниры в видимой области" value=""
            className="absolute inset-0 size-full cursor-pointer text-base opacity-0"
            onChange={event => onSelect(event.target.value)}>
            <option value="" disabled>Турниры в этой области</option>
            {points.map(point => <option key={point.id} value={point.id}>{point.title}</option>)}
          </select>
        </label>}
        <button type="button" className="rounded-xl bg-zinc-950/90 px-3 text-xs font-medium text-white"
          onClick={() => {
            request.current++;
            setGeo('idle');
            onSelect();
            if (current.current) showRussia(current.current);
          }}>
          Вся Россия
        </button>
        <button type="button" onClick={locate} disabled={geo === 'pending'}
          className="flex min-h-11 items-center gap-1 rounded-xl bg-zinc-950/90 px-3 text-xs font-medium text-white">
          <NavigationArrow size={16} aria-hidden />{geo === 'pending' ? 'Определяем…' : 'Мой регион'}
        </button>
      </div>
      <div className="pointer-events-none absolute inset-x-2 bottom-6 mx-auto flex max-w-sm
        flex-col items-center gap-1 text-center text-xs">
        {geo === 'unavailable' && <p role="status" className="rounded-lg bg-zinc-950/90 px-3 py-2">
          Геопозиция недоступна. Выберите регион на карте.
        </p>}
        {tileError && <p role="status" className="rounded-lg bg-zinc-950/90 px-3 py-2">Не удалось загрузить подложку карты.</p>}
        {note && <p role="status" className="rounded-lg bg-zinc-950/90 px-3 py-2">{note}
          {query.isError && <button type="button" className="pointer-events-auto ml-2 underline"
            onClick={() => void query.refetch()}>Повторить</button>}
        </p>}
      </div>
    </div>
  );
}
