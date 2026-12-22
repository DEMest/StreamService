'use client';

import { MagnifyingGlass } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';
import { AdCatalogBanner } from '../AdCatalogBanner';
import { Header } from '../Header';
import { Footer } from '../Footer';
import { ServiceNotice } from '../ServiceNotice';
import { CatalogError, CatalogLoading } from './CatalogStates';
import { pad } from '../afisha/design';

interface Props<T> {
  title: string;
  placeholder: string;
  items?: T[];
  query: { isPaused: boolean; isError: boolean; refetch: () => void };
  notice?: 'live' | 'archive';
  empty: ReactNode;
  terms: (item: T) => string;
  children: (item: T) => ReactNode;
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/ё/g, 'е');

// Все записи или организации уже есть в ответе. Поиск не меняет порядок выдачи
// и не посылает дополнительных запросов при каждом вводе.
export function ViewerCollection<T>({ title, placeholder, items, query, notice, empty, terms, children }: Props<T>) {
  const [search, setSearch] = useState('');
  const needle = normalize(search);
  const matches = needle ? items?.filter(item => normalize(terms(item)).includes(needle)) : items;

  return (
    <div className="viewer-page min-h-dvh flex flex-col">
      <Header />
      <main className="liga-catalog catalog-main w-full flex-1">
        {notice && <ServiceNotice showArchiveLink={notice === 'live'} />}
        <div className="catalog-heading viewer-heading">
          <h1>{title}</h1>
          {!!items?.length && <label className="catalog-search">
            <MagnifyingGlass aria-hidden />
            <input type="search" aria-label={placeholder} placeholder={placeholder} maxLength={100}
              value={search} onChange={event => setSearch(event.target.value)} />
          </label>}
        </div>
        <AdCatalogBanner />
        {!items && (query.isPaused ? <p role="status" className="catalog-note">Ждём подключения к сети…</p>
          : query.isError ? <CatalogError retry={() => void query.refetch()} />
          : <CatalogLoading compact label={`Загрузка раздела «${title}»…`} />)}
        {items?.length === 0 && empty}
        {!!items?.length && matches?.length === 0 && <div role="status" className="catalog-empty">
          <h2>Совпадений нет</h2>
          <p>Попробуйте другое название или измените запрос.</p>
          <button type="button" className="catalog-outline" onClick={() => setSearch('')}>Сбросить поиск</button>
        </div>}
        {!!matches?.length && notice === 'archive' && <div className="af">
          <div className="section"><h2>{needle ? 'Найдено' : 'Все записи'}<span className="mono red">{pad(matches.length)}</span></h2></div>
        </div>}
        {!!matches?.length && <div className="catalog-grid">{matches.map(item => children(item))}</div>}
      </main>
      <Footer />
    </div>
  );
}
