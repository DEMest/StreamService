'use client';

import { useRef, useState, type TouchEvent } from 'react';
import Link from 'next/link';
import { MobileSheet } from '@/components/MobileSheet';
import { ArrowLeft, MagnifyingGlass, SlidersHorizontal, X } from '@phosphor-icons/react';

export type FeedMode = 'live' | 'archive';

const filterFields = [
  { name: 'birthYear', label: 'Год рождения', type: 'number', placeholder: 'Например, 2012' },
  { name: 'weightClass', label: 'Весовая категория', type: 'text', placeholder: 'Например, 57 кг', maxLength: 100 },
  { name: 'lastName', label: 'Фамилия спортсмена', type: 'text', maxLength: 100 },
  { name: 'sport', label: 'Вид спорта', type: 'text', maxLength: 100 },
  { name: 'regionCode', label: 'Код региона', type: 'text', placeholder: 'Например, RU-NVS', maxLength: 32 },
] as const;

export type Filters = Partial<Record<(typeof filterFields)[number]['name'], string>>;

const modes = [
  { id: 'live', label: 'В эфире' },
  { id: 'archive', label: 'Архив' },
] as const;

interface ControlsProps {
  ready: boolean;
  mode: FeedMode;
  search: string;
  filters: Filters;
  onMode: (mode: FeedMode) => void;
  onSearch: (q: string) => void;
  onFilters: (filters: Filters) => void;
}

export function TournamentControls({ ready, mode, search, filters, onMode, onSearch, onFilters }: ControlsProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const touchStart = useRef<{ x: number; y: number }>();

  function toggleFilters() {
    if (!ready) return;
    if (!open) setDraft(filters);
    setOpen(!open);
  }

  function beginSwipe(event: TouchEvent<HTMLElement>) {
    if (event.touches.length !== 1 || (event.target as Element).closest('input, button')) {
      touchStart.current = undefined;
      return;
    }
    const point = event.touches[0];
    touchStart.current = { x: point.clientX, y: point.clientY };
  }

  function endSwipe(event: TouchEvent<HTMLElement>) {
    const start = touchStart.current;
    touchStart.current = undefined;
    if (!start) return;
    const point = event.changedTouches[0];
    const x = Math.abs(point.clientX - start.x);
    const y = Math.abs(point.clientY - start.y);
    if (x >= 45 && x > y * 1.5) toggleFilters();
  }

  return (
    <section aria-label="Управление лентой турниров"
      className="poster-controls shrink-0"
      onTouchStart={beginSwipe}
      onTouchEnd={endSwipe}
      onTouchCancel={() => { touchStart.current = undefined; }}
    >
      <div className="flex items-center justify-between gap-2">
        <h1><Link prefetch={false} href="/events" className="catalog-link"><ArrowLeft aria-hidden />Турниры</Link></h1>
        <div role="group" aria-label="Режим ленты" className="catalog-chips">
          {modes.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              disabled={!ready}
              aria-pressed={mode === id}
              onClick={() => onMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="catalog-tools">
        <label className="catalog-search">
          <MagnifyingGlass size={18} aria-hidden />
          <input
            type="search"
            disabled={!ready}
            aria-label="Поиск по названию или городу"
            placeholder="Название или город"
            maxLength={100}
            value={search}
            onChange={(event) => onSearch(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={!ready}
          aria-expanded={open}
          aria-controls="tournament-filters"
          onClick={toggleFilters}
          className="catalog-outline"
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          Фильтры
        </button>
      </div>
      <div id="tournament-filters" hidden={!open} className="md:col-span-2">
        {open && <MobileSheet title="Фильтры" onClose={() => setOpen(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const active: Filters = {};
              for (const { name } of filterFields) {
                const value = draft[name]?.trim();
                if (value) active[name] = name === 'birthYear' ? String(Number(value)) : value;
              }
              onFilters(active);
              setOpen(false);
            }}
            className="catalog-filters"
          >
            {filterFields.map(({ name, label, type, ...attributes }) => (
              <label key={name} className="min-w-0">
                <span>{label}</span>
                <input
                  {...attributes}
                  type={type}
                  {...(type === 'number' ? { min: 1900, max: 2100, step: 1 } : {})}
                  value={draft[name] ?? ''}
                  onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
                />
              </label>
            ))}
            <div className="catalog-filter-submit col-span-full">
              <button type="submit" className="catalog-action">
                Показать
              </button>
              <button
                type="button"
                onClick={() => { onFilters({}); setDraft({}); setOpen(false); }}
                className="catalog-link"
              >
                Сбросить фильтры
              </button>
            </div>
          </form>
        </MobileSheet>}
      </div>
      {!open && Object.keys(filters).length > 0 && (
        <div aria-label="Выбранные фильтры" className="flex gap-2 overflow-x-auto px-3 pb-2 sm:px-6 md:col-span-2">
          {filterFields.map(({ name, label }) => filters[name] && (
            <button
              key={name}
              type="button"
              aria-label={`Снять фильтр «${label}»`}
              onClick={() => {
                const remaining = { ...filters };
                delete remaining[name];
                onFilters(remaining);
              }}
              className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--wash)] px-2.5 py-1.5 text-sm"
            >
              {filters[name]} <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
