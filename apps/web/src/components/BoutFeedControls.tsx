'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MobileSheet } from './MobileSheet';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { api, type ApiSchemas } from '@/lib/api';
import { boutFilterParams, type BoutFilters } from '@/lib/bout-filters';

type EventDetail = ApiSchemas['EventDetailDto'];
type Suggestion = ApiSchemas['BoutAthleteSuggestionDto'];

const fieldClass = 'catalog-select w-full';

function SelectFilter({
  label, value, options, onChange,
}: {
  label: string;
  value?: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1 text-xs text-zinc-400">
      <label htmlFor={id}>{label}</label>
      <select id={id} className={fieldClass} value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="">Все</option>
        {value && !options.some((option) => option.value === value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function BoutFeedControls({
  eventUrl, venues, filters, chosenAthlete, viewingResults, onChange, onShowResults, compact,
}: {
  eventUrl: string;
  venues: EventDetail['venues'];
  filters: BoutFilters;
  chosenAthlete?: Suggestion;
  viewingResults: boolean;
  compact?: boolean;
  onChange: (filters: BoutFilters, showResults?: boolean) => void;
  onShowResults: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(filters.q ?? '');
  const [editing, setEditing] = useState(false);
  const [debounced, setDebounced] = useState('');
  const q = draft.trim();
  const search = boutFilterParams({ ...filters, q: debounced, athleteId: undefined }).toString();
  const showSuggestions = editing && Boolean(q) && q === debounced;
  const filterCount = [filters.venueNumber, filters.weightClass, filters.school, filters.birthYear].filter(Boolean).length;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q), 200);
    return () => window.clearTimeout(timer);
  }, [q]);

  const suggestions = useQuery({
    queryKey: ['bout-athlete-suggestions', eventUrl, search],
    queryFn: ({ signal }) => api.get<Suggestion[]>(`${eventUrl}/athlete-suggestions?${search}`, { signal }),
    enabled: showSuggestions,
    retry: false,
  });
  const options = useQuery({
    queryKey: ['bout-filter-options', eventUrl],
    queryFn: () => api.get<ApiSchemas['BoutFilterOptionsDto']>(`${eventUrl}/bout-filters`),
    enabled: expanded,
    staleTime: 30_000,
    retry: false,
  });

  function applySearch(athlete?: Suggestion) {
    const surname = athlete?.lastName ?? q;
    setEditing(false);
    setDraft(surname);
    const athleteId = athlete?.id ?? (surname === filters.q ? filters.athleteId : undefined);
    onChange({ ...filters, q: surname, athleteId }, Boolean(surname));
    if (athlete) searchInput.current?.blur();
  }

  function clearSearch() {
    setDraft('');
    setEditing(false);
    onChange({ ...filters, q: undefined, athleteId: undefined }, false);
  }

  const fields = expanded && (
    <>
      <div className="grid grid-cols-3 gap-2">
        <SelectFilter
          label="Ковёр"
          value={filters.venueNumber}
          options={venues.map(({ number, name }) => ({ value: String(number), label: name ? `${number} · ${name}` : String(number) }))}
          onChange={(venueNumber) => onChange({ ...filters, venueNumber })}
        />
        <SelectFilter
          label="Вес"
          value={filters.weightClass}
          options={(options.data?.weightClasses ?? []).map((value) => ({ value, label: value }))}
          onChange={(weightClass) => onChange({ ...filters, weightClass })}
        />
        <SelectFilter
          label="Школа"
          value={filters.school}
          options={(options.data?.schools ?? []).map((value) => ({ value, label: value }))}
          onChange={(school) => onChange({ ...filters, school })}
        />
      </div>
      {options.isPending && <p className="mt-1 text-xs text-zinc-400" role="status">Загружаем фильтры…</p>}
      {options.isError && <button type="button" className="mt-1 text-xs text-orange-200" onClick={() => void options.refetch()}>
        Не удалось загрузить фильтры. Повторить
      </button>}
      {(filterCount > 0 || filters.q) && <button
        type="button"
        className="mt-1 min-h-8 text-xs text-sky-300"
        onClick={() => {
          setDraft('');
          setEditing(false);
          onChange({}, false);
        }}
      >
        Сбросить фильтры
      </button>}
    </>
  );

  return (
    <div className="mx-auto max-w-3xl lg:max-w-[1600px] space-y-2 px-3 pb-2">
      <div className="flex items-start gap-2">
        <form
          className="relative min-w-0 flex-1"
          role="search"
          onSubmit={(event) => { event.preventDefault(); applySearch(); }}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setEditing(false); }}
          onKeyDown={(event) => { if (event.key === 'Escape') setEditing(false); }}
        >
          <div className="flex items-center rounded-lg border border-white/15 bg-zinc-900 focus-within:ring-1 focus-within:ring-zinc-500">
            <input
              ref={searchInput}
              type="search"
              aria-label="Фамилия спортсмена"
              placeholder="Поиск по фамилии"
              value={draft}
              maxLength={100}
              autoComplete="off"
              className="h-10 min-w-0 flex-1 rounded-l-lg bg-transparent px-2.5 text-sm outline-none"
              onFocus={() => setEditing(true)}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setEditing(true);
                if (!event.currentTarget.value.trim() && (filters.q || filters.athleteId)) {
                  onChange({ ...filters, q: undefined, athleteId: undefined }, false);
                }
              }}
            />
            <button type="submit" className="grid size-10 shrink-0 place-items-center" aria-label="Найти схватки">
              <MagnifyingGlass size={18} />
            </button>
          </div>
          {showSuggestions && (
            <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-[35dvh] overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 shadow-lg">
              {suggestions.isPending && <p className="p-3 text-xs text-zinc-400" role="status">Ищем спортсменов…</p>}
              {suggestions.isError && <p className="p-3 text-xs text-zinc-400" role="status">Подсказки недоступны.</p>}
              {suggestions.data?.length === 0 && <p className="p-3 text-xs text-zinc-400">Спортсмены не найдены.</p>}
              {!!suggestions.data?.length && <ul aria-label="Подсказки по фамилии" className="divide-y divide-white/10">
                {suggestions.data.map((athlete) => (
                  <li key={athlete.id}>
                    <button
                      type="button"
                      // В Safari потеря фокуса поля скрывает подсказку до click.
                      onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}
                      onClick={() => applySearch(athlete)}
                      className="w-full px-3 py-2 text-left text-sm hover:bg-zinc-800 focus-visible:bg-zinc-800"
                    >
                      <span className="block font-medium">{athlete.lastName} {athlete.firstName}</span>
                      <span className="block text-xs text-zinc-400">
                        {[athlete.school || 'Школа не указана', athlete.birthYear].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>}
            </div>
          )}
        </form>
        <button
          type="button"
          className="h-[42px] shrink-0 rounded-lg bg-zinc-800 px-3 text-sm"
          aria-expanded={expanded}
          aria-controls="bout-filter-options"
          onClick={() => setExpanded(!expanded)}
        >
          Фильтры{filterCount > 0 && ` · ${filterCount}`}
        </button>
      </div>
      {(filters.q || filters.birthYear) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300">
          {filters.q && <button type="button" className="inline-flex min-h-8 max-w-full items-center gap-1" onClick={clearSearch}>
            <span className="truncate">
              {chosenAthlete ? `${chosenAthlete.lastName} ${chosenAthlete.firstName} · ${chosenAthlete.school || 'Школа не указана'}` : filters.q}
            </span>
            <X className="shrink-0" size={14} />
            <span className="sr-only">Снять поиск по фамилии</span>
          </button>}
          {filters.birthYear && <button
            type="button"
            className="inline-flex min-h-8 items-center gap-1"
            onClick={() => onChange({ ...filters, birthYear: undefined })}
            aria-label={`Снять фильтр по году рождения ${filters.birthYear}`}
          >
            {filters.birthYear} г. р. <X size={14} />
          </button>}
          {filters.q && !viewingResults && (
            <button type="button" className="min-h-8 text-sky-300" onClick={onShowResults}>Результаты списком</button>
          )}
        </div>
      )}
      <div id="bout-filter-options" hidden={!expanded}>
        {expanded && (
          compact ? <MobileSheet title="Фильтры схваток" onClose={() => setExpanded(false)}>
            <div className="bout-filter-sheet">
              {fields}
              <button type="button" className="catalog-action" onClick={() => setExpanded(false)}>Готово</button>
            </div>
          </MobileSheet> : fields
        )}
      </div>
    </div>
  );
}
