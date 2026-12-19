'use client';

import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListBullets, NavigationArrow } from '@phosphor-icons/react';
import { divIcon, layerGroup, map, marker, type Map as LeafletMap } from 'leaflet';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { levels } from '@/lib/tournament';
import { addTournamentTiles } from '@/lib/tournament-map';
import { lastRegion, levelColors, mapBounds, region, saveRegion } from './map-region';
import { CatalogStatus, Coverage } from '@/components/catalog/CatalogStatus';
import { catalogParams, catalogPath, noun } from '@/lib/catalog';
import Link from 'next/link';
import { focusZoom, mapPointLabel, mapResults, markerTitle, pinType, worldMarker } from './world-marker';
import { MapEventCard } from './MapEventCard';

type MapData = ApiSchemas['EventMapDto'];
type Group = MapData['clusters'][number];
const groupTitle = (group: Group) => group.marker ? markerTitle(group) : `Приблизить группу турниров (${group.count})`;
const statusText = { live: 'Идёт сейчас', waiting: 'Предстоит', finished: 'Завершён' };

function visibleLng(center: number, lng: number) {
  return lng + 360 * Math.round((center - lng) / 360);
}

function zoomGroup(instance: LeafletMap | undefined, group: Group, onSelect: (id?: string) => void) {
  if (group.firstEventId) onSelect(group.firstEventId);
  else onSelect();
  if (!instance) return;
  const lng = visibleLng(instance.getCenter().lng, group.lng);
  instance.setView([group.lat, lng], group.firstEventId ? focusZoom(group.cityLevel) : Math.min(instance.getZoom() + (group.marker ? 2 : 3), 18));
}

function showRussia(instance: LeafletMap) {
  instance.fitBounds([[41, 19], [82, 191]], { animate: false });
}

function showWorld(instance: LeafletMap) {
  instance.fitBounds([[-65, -180], [80, 180]], { animate: false });
}

function markers(instance: LeafletMap, data: MapData, onSelect: (id?: string) => void, pins: Map<string, HTMLElement>) {
  const layer = layerGroup().addTo(instance);
  const center = instance.getCenter().lng;
  const places = new Map<string, HTMLElement>();
  for (const point of [...data.clusters, ...data.points]) {
    const lng = visibleLng(center, point.lng);
    const icon = document.createElement('span');
    let title: string;
    let click: () => void;
    if ('count' in point) {
      icon.className = `grid size-10 place-items-center rounded-full border-2 border-white
        bg-zinc-900 text-sm font-bold text-white shadow-lg`;
      icon.textContent = String(point.count);
      title = groupTitle(point);
      click = () => zoomGroup(instance, point, onSelect);
    } else {
      // При предельном увеличении все турниры одной площадки доступны
      // в списке. На карте оставляем один значок с наивысшим приоритетом.
      if (point.marker) {
        const key = `${point.lat}:${point.lng}`;
        const existing = places.get(key);
        if (existing) { pins.set(point.id, existing); continue; }
        places.set(key, icon);
      }
      const live = point.status === 'live';
      pins.set(point.id, icon);
      icon.className = `block m-2.5 size-5 rounded-full border-2 border-white shadow-lg
        data-[selected]:outline data-[selected]:outline-4 data-[selected]:outline-offset-[6px] data-[selected]:outline-zinc-950
        ${levelColors[point.level] ?? levelColors.local}
        ${live ? 'ring-4 ring-emerald-500 ring-offset-2 ring-offset-white' : ''}`;
      title = `${point.title} · ${levels[point.level] ?? levels.local}${live ? ' · Идёт сейчас' : ''}`;
      click = () => onSelect(point.id);
    }
    if (point.marker) {
      icon.replaceChildren();
      worldMarker(icon, point);
      title = markerTitle(point);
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
  return () => { pins.clear(); layer.remove(); };
}

export default function MapCanvas({ filters, onSelect, phone, selected, world, focus }: {
  world?: boolean; focus?: { lat: number; lng: number; cityLevel?: boolean };
  filters: string; onSelect: (id?: string) => void; phone?: boolean; selected?: string;
}) {
  const element = useRef<HTMLDivElement>(null);
  const current = useRef<LeafletMap>();
  const pins = useRef(new Map<string, HTMLElement>());
  const activeRow = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState('');
  const [tileError, setTileError] = useState(false);
  const [geo, setGeo] = useState<'idle' | 'pending' | 'unavailable'>('idle');
  const request = useRef(0);
  const initial = useRef(focus);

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
    if (world && initial.current) instance.setView([initial.current.lat, initial.current.lng], focusZoom(initial.current.cityLevel));
    else if (world) showWorld(instance);
    else if (saved) instance.setView([saved.lat, saved.lng], saved.zoom);
    else showRussia(instance);
    addTournamentTiles(instance, setTileError);

    const update = () => {
      const zoom = instance.getZoom();
      const { lat, lng } = instance.getCenter();
      setView(`bbox=${mapBounds(instance.getBounds())}&zoom=${Math.floor(zoom)}`);
      if (!world || zoom >= 5) saveRegion(lat, lng, zoom);
    };
    update();
    instance.on('moveend', update);
    // Карточка и клавиатура меняют высоту карты. Оставляем регион по центру.
    const resize = new ResizeObserver(() => instance.invalidateSize({ debounceMoveend: true }));
    resize.observe(element.current);
    const initialRequest = request.current;
    if (!world) navigator.permissions?.query?.({ name: 'geolocation' }).then(permission => {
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
  }, [locate, world]);

  const query = useQuery({
    queryKey: ['public-event-map', view, filters],
    queryFn: ({ signal }) => api.get<MapData>(`/v1/public/map/events?${view}${filters ? `&${filters}` : ''}`, { signal }),
    enabled: !!view,
    retry: retryRateLimitedRead,
    refetchInterval: 30_000,
  });
  const points = query.data?.points;
  const active = points?.find(point => point.id === selected);
  const nearby = world && active ? points?.filter(p => p.lat === active.lat && p.lng === active.lng) : undefined;
  useEffect(() => {
    if (!current.current || !query.data) return;
    return markers(current.current, query.data, onSelect, pins.current);
  }, [query.data, onSelect]);
  // Не пересоздаём маркеры при выборе, чтобы сохранить фокус с клавиатуры.
  useEffect(() => {
    if (!selected) return;
    const pin = pins.current.get(selected);
    pin?.setAttribute('data-selected', '');
    const row = activeRow.current;
    // При загрузке подробностей высота списка уменьшается.
    const resize = new ResizeObserver(() => row?.scrollIntoView({ block: 'nearest' }));
    if (row?.parentElement) resize.observe(row.parentElement);
    return () => {
      resize.disconnect();
      pin?.removeAttribute('data-selected');
    };
  }, [selected, query.data, onSelect]);

  const empty = points?.length === 0 && !query.data?.clusters.length;
  const note = query.isError ? 'Не удалось загрузить турниры.' : query.isPending ? 'Ищем турниры…'
    : query.data.truncated ? 'Приблизьте карту или сузьте фильтры.'
    : empty ? 'В этой области турниров нет.' : null;

  return <>
    <div className="relative min-h-0 min-w-0 flex-1">
      <div ref={element} aria-label="Турниры на карте" className="isolate size-full" />
      <div className={world ? 'catalog-map-buttons' : 'absolute right-2 top-2 flex gap-1'}>
        {!!points?.length && <label title="Турниры в видимой области"
          className={`relative grid size-11 place-items-center rounded-xl bg-zinc-950/90 text-white focus-within:ring-2 ${phone ? '' : 'lg:hidden'}`}>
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
            if (current.current) (world ? showWorld : showRussia)(current.current);
          }}>
          {world ? 'Весь мир' : 'Вся Россия'}
        </button>
        {world && <button type="button" onClick={() => {
          request.current++;
          setGeo('idle');
          onSelect();
          const saved = lastRegion();
          if (!current.current) return;
          if (saved && saved.zoom >= 5) current.current.setView([saved.lat, saved.lng], saved.zoom);
          else showRussia(current.current);
        }}>Мой регион</button>}
        <button type="button" onClick={locate} disabled={geo === 'pending'}
          className="flex min-h-11 items-center gap-1 rounded-xl bg-zinc-950/90 px-3 text-xs font-medium text-white">
          <NavigationArrow size={16} aria-hidden />{geo === 'pending' ? 'Определяем…' : world ? 'Где я' : 'Мой регион'}
        </button>
      </div>
      {nearby && nearby.length > 1 && <div className="catalog-map-near">
        <label>{active?.cityLevel ? 'Турниры в городе' : 'Турниры в этой точке'}
          <select value={selected} onChange={e => onSelect(e.target.value)}>
            {nearby.map(point => <option key={point.id} value={point.id}>
              {[mapPointLabel(point), point.title].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>
      </div>}
      <div className="pointer-events-none absolute inset-x-2 bottom-6 mx-auto flex max-w-sm text-white
        flex-col items-center gap-1 text-center text-xs">
        {geo === 'unavailable' && <p role="status" className="rounded-lg bg-zinc-950/90 px-3 py-2">
          Геопозиция недоступна. Выберите регион на карте.
        </p>}
        {tileError && <p role="status" className="rounded-lg bg-zinc-950/90 px-3 py-2">Не удалось загрузить подложку карты.</p>}
        {note && <p role="status" className={`rounded-lg bg-zinc-950/90 px-3 py-2 ${phone ? '' : 'lg:hidden'}`}>{note}
          {query.isError && <button type="button" className="pointer-events-auto ml-2 underline"
            onClick={() => void query.refetch()}>Повторить</button>}
        </p>}
      </div>
    </div>
    <div className={world ? 'catalog-map-panel' : phone ? 'contents' : 'contents lg:flex lg:w-[clamp(20rem,26vw,25rem)] lg:shrink-0 lg:flex-col lg:bg-surface-primary'}>
      {!phone && <section aria-label="Список турниров на карте" className="hidden min-h-0 flex-1 flex-col lg:flex">
        <h2 className="px-4 py-3 font-semibold">В этой области
          {world && query.data && <span className="catalog-count">{query.data.clusters.reduce((sum, item) => sum + item.count, query.data.points.length)}</span>}
        </h2>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
          {note && <p role="status" className="px-2 py-3 text-sm text-zinc-300">{note}
            {query.isError && <button type="button" className="ml-2 underline"
              onClick={() => void query.refetch()}>Повторить</button>}
          </p>}
          {world && <>
            <Coverage data={query.data?.coverage} map calendar />
            <Link prefetch={false} className="catalog-link" href={catalogPath('/events', catalogParams(new URLSearchParams(filters), 'events'))}>
              К списку турниров
            </Link>
          </>}
          {query.data && mapResults(query.data, world).map(row => {
            if ('count' in row) {
              const group = row;
              return <button key={`group:${group.lat}:${group.lng}`} type="button"
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-sm hover:bg-white/5"
                aria-label={groupTitle(group)} onClick={() => zoomGroup(current.current, group, onSelect)}>
                {world ? <span className="catalog-group">
                  <strong>{group.city && `${group.city} · `}{noun(group.count, ['турнир', 'турнира', 'турниров'])}</strong>
                  <CatalogStatus type={pinType(group)} label={group.broadcasting ? `В эфире · ${group.broadcasting}`
                    : group.live ? `Идут сейчас · ${group.live}` : undefined} />
                  {Boolean(group.broadcasting && group.live && group.live > group.broadcasting) &&
                    <span>Идут сейчас · {group.live}</span>}
                  <span className="catalog-link">{group.firstEventId ? 'Открыть турниры' : 'Приблизить группу'}</span>
                </span> : <>
                  <span className="grid min-h-9 min-w-9 place-items-center rounded-full bg-zinc-800 px-2 font-bold">{group.count}</span>
                  Приблизить группу
                </>}
              </button>;
            }
            const point = row;
            return (
              <button type="button" key={point.id} ref={selected === point.id ? activeRow : undefined}
                aria-current={selected === point.id} onClick={() => onSelect(point.id)}
                className="flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/5
                  focus-visible:ring-inset aria-[current=true]:bg-white/10">
                {!world && <span className={`mt-1 size-3 shrink-0 rounded-full ${levelColors[point.level] ?? levelColors.local}`} />}
                <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{point.title}
                  {world && <span className="mt-1 block text-xs font-normal text-zinc-400">
                    {[point.city, mapPointLabel(point)].filter(Boolean).join(' · ')}
                  </span>}
                  <span className="mt-1 block text-xs font-normal text-zinc-400">
                    {world ? <CatalogStatus type={pinType(point)} /> :
                      <span className={point.status === 'live' ? 'text-emerald-400' : ''}>{statusText[point.status]}</span>}
                    {' · '}{levels[point.level] ?? levels.local}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>}
      {selected && <MapEventCard key={selected} world={world} eventId={selected} onClose={() => onSelect()} />}
    </div>
  </>;
}
