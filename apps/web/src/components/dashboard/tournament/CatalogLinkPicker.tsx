'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { athletePath, eventPath, flag, uniqueItems } from '@/lib/catalog';
import { tournamentDates } from '@/lib/tournament';
import { buttonClass, Field, inputClass, primaryClass } from './StudioFields';

type EventCard = ApiSchemas['EventFeedCardDto'];
type AthleteCard = ApiSchemas['AthleteCardDto'];
type Candidate = EventCard | AthleteCard;
type Kind = 'event' | 'athlete';

export function fillEmpty(form: HTMLFormElement, name: string, value?: string | null) {
  const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (!field || field.disabled || field.value.trim() || !value) return false;
  const max = 'maxLength' in field ? field.maxLength : -1;
  field.value = max > 0 ? value.slice(0, max) : value;
  return true;
}

export function linkChange(data: FormData, name: string) {
  if (!data.has(name)) return {};
  return { catalogRef: String(data.get(name)) || null };
}

function details(item: Candidate) {
  if ('catalog' in item && item.catalog) {
    return {
      ref: item.catalog.externalRef, linked: item.catalog.source === 'local', title: item.title,
      info: [tournamentDates(item), item.city, item.catalog.country, ...item.catalog.disciplines, ...item.catalog.ageGroups],
    };
  }
  if ('lastName' in item) return {
    ref: item.externalRef, linked: item.source === 'local', title: `${item.lastName} ${item.firstName}`,
    info: [flag(item.countryCode), item.country, ...item.disciplines, ...item.ageGroups, ...item.weightClasses,
      item.rank && `№ ${item.rank} в мире`],
  };
}

async function search(kind: Kind, q: string, cursor: string | null, signal: AbortSignal) {
  const query = new URLSearchParams({ q, source: 'uww', limit: '8' });
  if (cursor) query.set('cursor', cursor);
  if (kind === 'event') {
    query.set('catalog', 'world');
    return api.get<ApiSchemas['EventFeedPageDto']>(`/v1/public/events?${query}`, { signal });
  }
  return api.get<ApiSchemas['AthleteCatalogPageDto']>(`/v1/public/athletes?${query}`, { signal });
}

function Finder({ kind, select, cancel }: { kind: Kind; select: (item: Candidate) => void; cancel: () => void }) {
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);
  const ready = term.length >= 2 && term === query.trim();
  const result = useInfiniteQuery({
    queryKey: ['studio-catalog-search', kind, term],
    queryFn: ({ pageParam, signal }) => search(kind, term, pageParam, signal),
    initialPageParam: null as string | null, getNextPageParam: page => page.nextCursor,
    enabled: ready, retry: retryRateLimitedRead, staleTime: 30_000, gcTime: 0,
  });
  const coverage = result.data?.pages[0]?.coverage;
  const items = uniqueItems<Candidate>(result.data?.pages);
  return <div className="space-y-2">
    <Field label={kind === 'event' ? 'Название турнира или город' : 'Имя или фамилия спортсмена'}>
      <input type="search" autoComplete="off" maxLength={100} className={inputClass} value={query} autoFocus
        onKeyDown={e => {
          if (e.key === 'Enter') e.preventDefault();
          if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        }} onChange={e => setQuery(e.target.value)} />
    </Field>
    <div role="status" className="text-sm text-studio-muted">
      {query.trim().length < 2 ? 'Введите хотя бы два символа.' : !ready || result.isPending ? 'Ищем…'
        : coverage && !coverage.enabled.includes('uww') ? 'Международный поиск пока отключён. Можно продолжить без привязки.'
        : result.isError || coverage?.unavailable.includes('uww') ? 'Часть данных временно недоступна. Можно сохранить форму без привязки.'
        : !items.length && !result.hasNextPage ? 'Совпадений нет. Попробуйте другое написание.' : null}
    </div>
    {ready && <div className="max-h-72 space-y-2 overflow-auto">
      {items.map(item => {
        const data = details(item);
        if (!data?.ref) return null;
        return <button key={item.id} type="button" onClick={() => select(item)} disabled={data.linked}
          className="block w-full rounded-lg border border-studio-control p-3 text-left hover:enabled:border-zinc-400 disabled:opacity-70">
          <strong className="block break-words">{data.title}</strong>
          <span className="block text-xs text-studio-label">{data.info.filter(Boolean).join(' · ')}</span>
          {data.linked && <span className="text-xs text-studio-warning">Уже есть привязка</span>}
        </button>;
      })}
    </div>}
    <div className="flex flex-wrap gap-2">
      {ready && result.isError && <button className={buttonClass} type="button" onClick={() =>
        result.isFetchNextPageError ? void result.fetchNextPage() : void result.refetch()}>Повторить поиск</button>}
      {ready && result.hasNextPage && !result.isError && <button className={buttonClass} type="button" disabled={result.isFetching}
        onClick={() => void result.fetchNextPage()}>Ещё результаты</button>}
      <button className={buttonClass} type="button" onClick={cancel}>Закрыть поиск</button>
    </div>
  </div>;
}

export function CatalogLinkPicker({ kind, initial, name, onEdit, prefill }: {
  kind: Kind; initial?: string; name: string; onEdit?: () => void;
  prefill: (form: HTMLFormElement, item: Candidate) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Candidate>();
  const [selected, setSelected] = useState(initial);
  const [label, setLabel] = useState('');
  const [fill, setFill] = useState(true);
  const preview = choice && details(choice);
  const path = kind === 'event' ? eventPath : athletePath;
  const changed = selected !== initial;
  function edit(value: string | undefined, title = '') {
    setChoice(undefined);
    setLabel(title);
    setSelected(value);
    setOpen(false);
    onEdit?.();
  }
  return <div className="studio-catalog-link min-w-0 space-y-3 rounded-lg border border-studio-line p-3 text-sm text-studio-body sm:col-span-2"
    onChange={e => e.stopPropagation()}>
    {changed && <input type="hidden" name={name} value={selected ?? ''} />}
    <div className="flex flex-wrap items-center gap-2">
      <strong>{kind === 'event' ? 'Международный турнир' : 'Международный профиль'} · UWW</strong>
      {!open && <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
        {selected ? 'Изменить привязку' : kind === 'event' ? 'Найти турнир' : 'Найти спортсмена'}
      </button>}
      {selected && !open && <button type="button" className={buttonClass} onClick={() => edit(undefined)}>Отвязать</button>}
    </div>
    {selected && <Link prefetch={false} target="_blank" rel="noopener noreferrer" className="block break-words underline"
      href={path(selected)}>{label || selected.split(':').pop()?.replaceAll('-', ' ') || 'Открыть'}</Link>}
    {changed && <p role="status" className="max-lg:text-amber-200 lg:text-studio-warning">
      {selected ? 'Привязка вступит в силу после сохранения формы.' : 'При сохранении связь будет снята. Данные и видео останутся.'}
      <button className="ml-2 underline" type="button" onClick={() => edit(initial)}>Отменить изменение связи</button>
    </p>}
    {open && !choice && <Finder kind={kind} select={setChoice} cancel={() => setOpen(false)} />}
    {open && choice && preview?.ref && <div className="space-y-3">
      <p className="font-semibold">{preview.title}</p>
      <p className="text-studio-label">{preview.info.filter(Boolean).join(' · ')}</p>
      <Link prefetch={false} className="block underline" target="_blank" rel="noopener noreferrer"
        href={path(preview.ref)}>Открыть в каталоге</Link>
      <p>{kind === 'event' ? 'Убедитесь, что это тот же турнир.' : 'Проверьте страну и категорию. Фамилии могут совпадать.'}</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={fill} onChange={e => setFill(e.target.checked)} />
        Заполнить только пустые поля
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} onClick={e => {
          if (fill && e.currentTarget.form) prefill(e.currentTarget.form, choice);
          edit(preview.ref, preview.title);
        }}>Подтвердить привязку</button>
        <button type="button" className={buttonClass} onClick={() => setChoice(undefined)}>Вернуться к поиску</button>
        <button type="button" className={buttonClass} onClick={() => { setOpen(false); setChoice(undefined); }}>Отмена</button>
      </div>
    </div>}
  </div>;
}
