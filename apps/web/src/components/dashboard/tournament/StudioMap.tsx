'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { circleMarker, map, type CircleMarker, type LatLngTuple, type Map as LeafletMap } from 'leaflet';
import { addTournamentTiles } from '@/lib/tournament-map';

export default function StudioMap({ point, focus, onPick }: {
  point: LatLngTuple | null;
  focus?: LatLngTuple;
  onPick: (point: LatLngTuple) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const currentMap = useRef<LeafletMap>();
  const marker = useRef<CircleMarker>();
  const initialPoint = useRef(point);
  const [tileError, setTileError] = useState(false);

  useEffect(() => {
    if (!element.current) return;
    const initial = initialPoint.current;
    const instance = map(element.current, { scrollWheelZoom: false })
      .setView(initial ?? [58, 89], initial ? 13 : 3);
    addTournamentTiles(instance, setTileError);
    const resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    resize.observe(element.current);
    currentMap.current = instance;
    return () => {
      resize.disconnect();
      instance.remove();
      currentMap.current = undefined;
      marker.current = undefined;
    };
  }, []);

  useEffect(() => {
    const instance = currentMap.current;
    if (!instance) return;
    const pick = ({ latlng }: { latlng: { lat: number; lng: number } }) => {
      const wrapped = instance.wrapLatLng(latlng);
      onPick([Number(wrapped.lat.toFixed(6)), Number(wrapped.lng.toFixed(6))]);
    };
    instance.on('click', pick);
    return () => { instance.off('click', pick); };
  }, [onPick]);

  useEffect(() => {
    if (focus) currentMap.current?.setView(focus, 16, { animate: false });
  }, [focus]);

  const lat = point?.[0];
  const lng = point?.[1];
  useEffect(() => {
    const instance = currentMap.current;
    if (!instance) return;
    if (lat == null || lng == null) {
      marker.current?.remove();
      marker.current = undefined;
    } else if (marker.current) {
      marker.current.setLatLng([lat, lng]);
    } else {
      marker.current = circleMarker([lat, lng], {
        color: '#18181b', fillColor: '#f97316', fillOpacity: 1, radius: 8, interactive: false,
      }).addTo(instance);
    }
  }, [lat, lng]);

  return <>
    <div ref={element} aria-label="Карта места проведения" className="relative isolate h-60 w-full rounded-lg" />
    {tileError && <p role="status" className="text-sm text-studio-muted">Карта загружается с ошибкой. Координаты можно ввести вручную.</p>}
  </>;
}
