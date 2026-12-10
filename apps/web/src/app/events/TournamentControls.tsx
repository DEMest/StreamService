'use client';

import { useRef, useState, type TouchEvent } from 'react';
import Link from 'next/link';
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

const inputClass = 'min-w-0 w-full rounded-lg border border-white/15 bg-surface-primary px-3 py-2 text-base text-white';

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
    <header
      className="relative z-10 grid max-h-[60dvh] shrink-0 items-center overflow-y-auto border-b border-white/10
        bg-surface-elevated pt-[env(safe-area-inset-top)] md:grid-cols-[auto_minmax(0,1fr)] md:gap-x-4 md:rounded-2xl md:border"
      onTouchStart={beginSwipe}
      onTouchEnd={endSwipe}
      onTouchCancel={() => { touchStart.current = undefined; }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 sm:px-6 md:gap-x-5 md:pr-0">
        <div className="flex items-center gap-2">
          <Link href="/" aria-label="На главную" title="На главную"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-zinc-300
              hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 lg:px-3">
            <ArrowLeft size={20} aria-hidden="true" />
            <span className="hidden lg:inline">На главную</span>
          </Link>
          <h1 className="text-lg font-bold tracking-tight text-white sm:text-2xl">Турниры</h1>
        </div>
        <div role="group" aria-label="Режим ленты" className="flex gap-1 rounded-xl bg-surface-primary p-1">
          {modes.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              disabled={!ready}
              aria-pressed={mode === id}
              onClick={() => onMode(id)}
              className="rounded-lg px-3 py-1.5 text-sm font-semibold text-zinc-300 hover:text-white
                aria-pressed:bg-zinc-100 aria-pressed:text-zinc-950"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2 px-3 pb-2 sm:px-6 md:w-full md:max-w-xl md:justify-self-end md:py-3 md:pl-0">
        <label className="relative min-w-0 grow">
          <MagnifyingGlass
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
            size={18}
            aria-hidden="true"
          />
          <input
            type="search"
            disabled={!ready}
            aria-label="Поиск по названию или городу"
            placeholder="Название или город"
            maxLength={100}
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            className={`${inputClass} pl-9`}
          />
        </label>
        <button
          type="button"
          disabled={!ready}
          aria-expanded={open}
          aria-controls="tournament-filters"
          onClick={toggleFilters}
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-2.5
            text-sm font-semibold text-white aria-expanded:bg-zinc-700 sm:px-3"
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          Фильтры
        </button>
      </div>
      <div id="tournament-filters" hidden={!open} className="md:col-span-2">
        {open && (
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
            className="max-h-[45dvh] space-y-3 overflow-y-auto overscroll-contain border-t border-white/10
              px-4 py-3 sm:px-6"
          >
            <div className="grid gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
              {filterFields.map(({ name, label, type, ...attributes }) => (
                <label key={name} className="min-w-0 space-y-1 text-sm text-zinc-300">
                  <span>{label}</span>
                  <input
                    {...attributes}
                    type={type}
                    {...(type === 'number' ? { min: 1900, max: 2100, step: 1 } : {})}
                    value={draft[name] ?? ''}
                    onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
                    className={inputClass}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="submit" className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-bold text-zinc-950">
                Применить
              </button>
              <button
                type="button"
                onClick={() => { onFilters({}); setDraft({}); }}
                className="py-2 text-sm text-zinc-300 underline"
              >
                Сбросить фильтры
              </button>
            </div>
          </form>
        )}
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
              className="flex shrink-0 items-center gap-1 rounded-full bg-zinc-700 px-2.5 py-1.5 text-xs text-white"
            >
              {filters[name]} <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
