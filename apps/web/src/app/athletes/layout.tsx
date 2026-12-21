import { Suspense, type ReactNode } from 'react';
import { Header } from '@/components/Header';
import { CatalogLoading } from '@/components/catalog/CatalogStates';

export default function AthletesLayout({ children }: { children: ReactNode }) {
  return <div className="flex h-dvh flex-col bg-white">
    <Header />
    <main className="liga-catalog catalog-scroll">
      <div className="catalog-main">
        <Suspense fallback={<CatalogLoading compact label="Загружаем спортсменов…" />}>{children}</Suspense>
      </div>
    </main>
  </div>;
}
