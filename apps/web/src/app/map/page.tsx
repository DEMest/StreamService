import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Header } from '@/components/Header';
import { DEFAULT_OG_IMAGE } from '@/lib/seo';
import { TournamentMap } from './TournamentMap';

const description = 'Предстоящие, идущие и завершённые спортивные турниры на карте.';

export const metadata: Metadata = {
  title: 'Карта турниров',
  description,
  alternates: { canonical: '/map' },
  openGraph: { type: 'website', title: 'Карта турниров', description, url: '/map', images: [DEFAULT_OG_IMAGE] },
};

export default function MapPage() {
  return (
    <div className="flex h-dvh flex-col bg-white">
      <Header />
      <Suspense fallback={<div className="liga-catalog catalog-map" role="status">
        <span className="sr-only">Загружаем карту…</span>
        <div className="catalog-skeleton flex-1 m-4" />
      </div>}>
        <TournamentMap />
      </Suspense>
    </div>
  );
}
