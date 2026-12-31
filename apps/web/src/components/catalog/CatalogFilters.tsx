'use client';

import { MagnifyingGlass, MapTrifold, SlidersHorizontal, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { revealItem } from '@/components/catalog/revealItem';
import { useState, type FormEvent } from 'react';
import { catalogParams, catalogPath, paramsFromForm, type CatalogKind } from '@/lib/catalog';
import { levels } from '@/lib/tournament';
import { MobileSheet } from '@/components/MobileSheet';
import { useCatalogDesktop, type CatalogControls } from './useCatalog';

const quick = {
  events: [['', 'Все'], ['broadcast', 'В эфире'], ['upcoming', 'Предстоящие'], ['past', 'Прошедшие']],
  athletes: [['', 'Все спортсмены'], ['local', 'Наши'], ['uww', 'Международные'], ['recordings', 'С видеозаписями']],
  map: [['', 'Всё время'], ['today', 'Сегодня'], ['now', 'Сейчас'], ['upcoming', 'Ближайшие'], ['past', 'Прошедшие']],
};
const periods = { today: 'Сегодня', now: 'Идут сейчас', upcoming: 'Предстоящие', past: 'Прошедшие', month: 'Текущий месяц' };
const sources = { local: 'Liga Live', uww: 'Международные', historical: 'Исторический архив' };
const sortOptions = { date: 'Сначала ранние', recent: 'Сначала новые' };
const fieldLabels: Record<string, string> = {
  sport: 'Вид спорта', country: 'Страна', regionCode: 'Код региона', city: 'Город', year: 'Год турнира',
  from: 'С даты', to: 'По дату', lastName: 'Фамилия', birthYear: 'Год рождения', birthYearFrom: 'Год рождения от',
  birthYearTo: 'Год рождения до', discipline: 'Дисциплина', ageGroup: 'Возрастная категория',
  weightClass: 'Весовая категория', level: 'Уровень', broadcast: 'Только наши эфиры', recordings: 'С записями',
  subscriptions: 'Подписки', source: 'Источник', period: 'Период', sort: 'Сортировка',
};
const labels = new Map(Object.entries({ ...levels, ...periods, ...sources, ...sortOptions }));
const category = (kind: CatalogKind, params: URLSearchParams) => {
  if (kind === 'athletes') return params.has('recordings') ? 'recordings' : params.get('source') ?? '';
  if (kind === 'events' && params.has('broadcast')) return 'broadcast';
  return params.get('period') ?? '';
};

export function quickFilter(kind: CatalogKind, params: URLSearchParams, option: string) {
  const next = new URLSearchParams(params);
  if (kind === 'athletes') {
    next.delete('source');
    next.delete('recordings');
    if (option === 'recordings') next.set('recordings', '1');
    else if (option) next.set('source', option);
  } else {
    next.delete('period');
    if (kind === 'events') next.delete('broadcast');
    if (option === 'broadcast') next.set('broadcast', '1');
    else if (option) next.set('period', option);
  }
  return next;
}

function FilterForm({ controls }: { controls: CatalogControls }) {
  const { kind, params, apply, reset } = controls;
  const [error, setError] = useState('');
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = paramsFromForm(e.currentTarget);
    if ((next.get('from') ?? '') > (next.get('to') ?? '9999')) return setError('Дата окончания раньше даты начала.');
    if (Number(next.get('birthYearFrom')) > Number(next.get('birthYearTo') ?? '2100')) return setError('Проверьте годы рождения.');
    apply(next);
  }
  function input(key: string, placeholder?: string, maxLength = 100) {
    return <label>{fieldLabels[key]}
      <input name={key} maxLength={maxLength} placeholder={placeholder} defaultValue={params.get(key) ?? ''} />
    </label>;
  }
  function number(key: string) {
    return <label>{fieldLabels[key]}<input name={key} type="number" min={key === 'year' ? 1896 : 1900} max={2100}
      defaultValue={params.get(key) ?? ''} /></label>;
  }
  function select(key: string, values: Record<string, string>, placeholder = 'Все') {
    return <label>{fieldLabels[key]}<select name={key} defaultValue={params.get(key) ?? ''}>
      <option value="">{placeholder}</option>
      {Object.entries(values).map(([v, label]) => <option value={v} key={v}>{label}</option>)}
    </select></label>;
  }
  function checkbox(key: string) {
    return <label className="catalog-check"><input name={key} type="checkbox" value="1" defaultChecked={params.has(key)} />
      {fieldLabels[key]}</label>;
  }
  return <form className="catalog-filters" aria-label="Параметры поиска" onSubmit={submit}>
    {kind !== 'athletes' && <>
      {select('period', periods, 'Всё время')}
      {number('year')}
      {['from', 'to'].map(key => <label key={key}>{fieldLabels[key]}
        <input type="date" name={key} min="1896-01-01" max="2100-12-31" defaultValue={params.get(key) ?? ''} />
      </label>)}
    </>}
    {input('country', 'Страна или код', 80)}
    {kind !== 'athletes' && <>{input('regionCode', 'RU-NVS', 32)}{input('city')}{select('level', levels)}</>}
    {input('sport')}{input('discipline')}{input('ageGroup', 'Например, U17', 50)}
    {kind !== 'map' && input('weightClass', 'Например, 57 кг')}
    {kind === 'events' && <>{input('lastName')}{number('birthYear')}{select('sort', sortOptions, 'Рекомендуемые')}</>}
    {kind === 'map' && <>{number('birthYearFrom')}{number('birthYearTo')}</>}
    {select('source', kind === 'athletes' ? { local: sources.local, uww: sources.uww } : sources)}
    <div className="catalog-filter-actions">
      <div className="catalog-filter-checks">
        {kind !== 'athletes' && checkbox('broadcast')}
        {checkbox('recordings')}
        {kind === 'events' && checkbox('subscriptions')}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="catalog-filter-submit">
        <button type="submit" className="catalog-action">Показать</button>
        <button type="button" className="catalog-link" onClick={reset}>Сбросить фильтры</button>
      </div>
      {kind === 'events' && <Link prefetch={false} href={catalogPath('/map', catalogParams(params, 'map'))} className="catalog-link">
        <MapTrifold aria-hidden />На карту
      </Link>}
    </div>
  </form>;
}

export function CatalogFilters({ controls, hasBroadcast }: { controls: CatalogControls; hasBroadcast?: boolean }) {
  const { kind, params, apply, expanded, setExpanded, query, setQuery } = controls;
  const compact = !useCatalogDesktop(false);
  const form = expanded && <FilterForm key={params.toString()} controls={controls} />;
  const selected = category(kind, params);
  const placeholder = kind === 'athletes' ? 'Фамилия или имя' : 'Турнир или город';
  const options = quick[kind];
  const tags = Array.from(params.entries()).filter(([key, value]) => key !== 'q' &&
    !((key === selected || ['period', 'source'].includes(key) && value === selected) && options.some(([k]) => k === selected)));
  return <div className="catalog-controls" onKeyDown={e => {
    if (!compact && e.key === 'Escape' && !(e.target instanceof HTMLOptionElement)) setExpanded(false);
  }}>
    <div className="catalog-strip">
      <div role="group" aria-label={kind === 'athletes' ? 'Категории спортсменов' : 'Период'} className="catalog-chips">
        {options.map(([key, label]) => (
          <button key={key} type="button" ref={selected === key ? revealItem : undefined} aria-pressed={selected === key}
            onClick={() => apply(quickFilter(kind, params, key))}>
            {key === 'broadcast' && hasBroadcast && <span className="catalog-air-dot" aria-hidden />}{label}
          </button>
        ))}
      </div>
      <div className="catalog-tools">
        <label className="catalog-search">
          <MagnifyingGlass size="1.15em" aria-hidden />
          <input value={query} onChange={e => setQuery(e.target.value)} type="search" maxLength={100}
            placeholder={placeholder} aria-label={placeholder} />
        </label>
        <button type="button" className="catalog-outline" aria-expanded={expanded} aria-controls="catalog-more"
          onClick={() => setExpanded(!expanded)}>
          <SlidersHorizontal aria-hidden size="1.15em" />Фильтры
        </button>
      </div>
    </div>
    <div id="catalog-more" hidden={!expanded}>
      {compact && expanded ? <MobileSheet title="Фильтры" onClose={() => setExpanded(false)}>{form}</MobileSheet> : form}
    </div>
    {!expanded && tags.length > 0 && <div className="catalog-tags">
      {tags.map(([key, value]) => <button key={key} type="button" onClick={() => {
        const next = new URLSearchParams(params);
        next.delete(key);
        apply(next);
      }}>
        {fieldLabels[key]}{value !== '1' && ` · ${labels.get(value) ?? value}`}<X size={14} aria-hidden />
      </button>)}
    </div>}
  </div>;
}
