'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { CatalogFilters } from '@/components/catalog/CatalogFilters';
import { CatalogStatus } from '@/components/catalog/CatalogStatus';
import { useCatalog } from '@/components/catalog/useCatalog';
import { useSearchParams } from 'next/navigation';

const MapCanvas = dynamic(() => import('./MapCanvas'), {
  ssr: false, loading: () => <p role="status" className="m-auto">Загружаем карту…</p>,
});

export function TournamentMap() {
  const controls = useCatalog('map');
  const url = useSearchParams();
  const id = url.get('event');
  const lat = Number(url.get('lat'));
  const lng = Number(url.get('lng'));
  const focus = id && url.has('lat') && url.has('lng') && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng, cityLevel: url.get('place') === 'city' } : undefined;
  const [selected, setSelected] = useState<string | undefined>(id || undefined);
  const filters = controls.params.toString();
  useEffect(() => { setSelected(id || undefined); }, [filters, id]);
  const select = useCallback((next?: string) => {
    controls.setExpanded(false);
    setSelected(next);
  }, [controls.setExpanded]);
  return <main className="liga-catalog catalog-map">
    <h1 className="sr-only">Карта турниров</h1>
    <div className="catalog-map-tools">
      <CatalogFilters controls={{ ...controls, apply: next => { setSelected(undefined); controls.apply(next); },
        reset: () => { setSelected(undefined); controls.reset(); } }} />
      {!controls.expanded && <ul aria-label="Обозначения" className="catalog-legend">
        {(['broadcasting', 'live', 'calendar', 'upcoming', 'finished'] as const).map(type => (
          <li key={type}><CatalogStatus type={type} /></li>
        ))}
      </ul>}
    </div>
    <div className="catalog-map-body">
      <MapCanvas filters={`catalog=world&${filters}`} world focus={focus} selected={selected} onSelect={select} />
    </div>
  </main>;
}
