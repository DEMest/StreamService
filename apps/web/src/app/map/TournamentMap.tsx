'use client';

import dynamic from 'next/dynamic';
import { SlidersHorizontal } from '@phosphor-icons/react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CatalogFilters } from '@/components/catalog/CatalogFilters';
import { CatalogStatus } from '@/components/catalog/CatalogStatus';
import { useCatalog, useCatalogDesktop } from '@/components/catalog/useCatalog';
import { useSearchParams } from 'next/navigation';
import { levels } from '@/lib/tournament';
import { levelColors } from './map-region';

const MapCanvas = dynamic(() => import('./MapCanvas'), {
  ssr: false, loading: () => <p role="status" className="m-auto">Загружаем карту…</p>,
});

const fieldClass = 'mt-1 w-full min-w-0 rounded-lg border border-white/15 bg-surface-primary px-2 py-2 text-base';

function MapFilters({ filters, onApply }: {
  filters: URLSearchParams; onApply: (next: URLSearchParams) => void;
}) {
  const [invalidYears, setInvalidYears] = useState(false);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === 'string' && value.trim()) params.set(key, value.trim());
    });
    const from = params.get('birthYearFrom');
    const to = params.get('birthYearTo');
    if (from && to && Number(from) > Number(to)) {
      setInvalidYears(true);
      return;
    }
    onApply(params);
  }

  return (
    <form onSubmit={apply} className="mx-auto max-w-3xl space-y-3 pb-3 text-sm">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label>Вид спорта
          <input name="sport" defaultValue={filters.get('sport') ?? ''} maxLength={100} className={fieldClass} />
        </label>
        <label>Код региона
          <input name="regionCode" defaultValue={filters.get('regionCode') ?? ''} maxLength={32}
            className={fieldClass} placeholder="RU-NVS" />
        </label>
        <label>Год рождения от
          <input name="birthYearFrom" defaultValue={filters.get('birthYearFrom') ?? ''}
            type="number" min={1900} max={2100} className={fieldClass} />
        </label>
        <label>Год рождения до
          <input name="birthYearTo" defaultValue={filters.get('birthYearTo') ?? ''}
            type="number" min={1900} max={2100} className={fieldClass} />
        </label>
      </div>
      {invalidYears && <p role="alert" className="text-orange-200">Начальный год должен быть не позже конечного.</p>}
      <label className="block">Статус турнира
        <select name="state" defaultValue={filters.get('state') ?? ''} className={fieldClass}>
          <option value="">Все турниры</option>
          <option value="live">Идут сейчас</option>
          <option value="waiting">Предстоящие</option>
          <option value="finished">Завершённые за 30 дней</option>
        </select>
      </label>
      <div className="flex items-center gap-4">
        <button type="submit" className="min-h-11 rounded-xl bg-white px-4 font-bold text-zinc-950">Показать</button>
        <button type="button" className="min-h-11 underline" onClick={() => onApply(new URLSearchParams())}>
          Сбросить фильтры
        </button>
      </div>
    </form>
  );
}

export function TournamentMap({ phone }: { phone: boolean }) {
  const desktop = useCatalogDesktop(phone);
  return desktop ? <WorldMap /> : <MobileMap phone={phone} />;
}

function WorldMap() {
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

function MobileMap({ phone }: { phone: boolean }) {
  const [filters, setFilters] = useState(() => new URLSearchParams());
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const select = useCallback((id?: string) => {
    setOpen(false);
    setSelected(id);
  }, []);

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="max-h-[70%] shrink-0 overflow-y-auto bg-surface-elevated px-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 py-2">
          <h1 className="text-lg font-bold text-white">Карта турниров</h1>
          <button type="button" aria-expanded={open} aria-controls="map-filters"
            className="flex min-h-11 items-center gap-1 rounded-xl bg-zinc-800 px-3 text-sm font-medium"
            onClick={() => { setOpen(!open); setSelected(undefined); }}>
            <SlidersHorizontal size={17} aria-hidden /> Фильтры{filters.size > 0 && ` · ${filters.size}`}
          </button>
        </div>
        <div id="map-filters" hidden={!open}>
          {open && <MapFilters filters={filters} onApply={next => { setFilters(next); setOpen(false); }} />}
        </div>
        {!open && <ul aria-label="Обозначения" className="mx-auto flex max-w-3xl flex-wrap gap-x-3 gap-y-1 pb-3 text-xs">
          {Object.entries(levels).map(([level, label]) => (
            <li key={level} className="flex items-center gap-1.5">
              <span className={`size-3 rounded-full ${levelColors[level]}`} />{label}
            </li>
          ))}
          <li className="flex items-center gap-1.5">
            <span className="size-3 rounded-full border-2 border-emerald-400" />Идёт сейчас
          </li>
        </ul>}
      </header>
      <div className={`flex min-h-0 flex-1 flex-col ${phone ? '' : 'lg:flex-row'}`}>
        <MapCanvas phone={phone} filters={filters.toString()} selected={selected} onSelect={select} />
      </div>
    </main>
  );
}
