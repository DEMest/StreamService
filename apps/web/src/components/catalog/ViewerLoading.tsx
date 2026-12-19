'use client';

import { Header } from '@/components/Header';
import { CatalogLoading } from './CatalogStates';

type Section = 'home' | 'streams' | 'archive' | 'search';

const titles: Record<Section, string> = {
  home: 'Главная', streams: 'Трансляции', archive: 'Архив трансляций', search: 'Поиск',
};

// Первый модуль главной и её обзор могут загружаться независимо.
// Во вложенном состоянии шапка и main уже присутствуют в Landing.
export function OverviewLoading() {
  return <div data-route-loading="overview" className="liga-catalog catalog-main hidden lg:block">
    <CatalogLoading label="Загружаем обзор…" />
  </div>;
}

export function ViewerLoading({ section }: { section: Section }) {
  const title = titles[section];
  return <div data-route-loading={section} className="viewer-page hidden min-h-dvh flex-col lg:flex">
    <Header phone={false} />
    <main className="liga-catalog catalog-main w-full flex-1">
      {section !== 'home' && <div className="catalog-heading viewer-heading"><h1>{title}</h1></div>}
      <CatalogLoading compact={section !== 'home'} label={`Загрузка раздела «${title}»…`} />
    </main>
  </div>;
}

export function TournamentLoading() {
  return <main data-route-loading="events" className="liga-catalog catalog-scroll hidden lg:block">
    <div className="catalog-main"><CatalogLoading /></div>
  </main>;
}
