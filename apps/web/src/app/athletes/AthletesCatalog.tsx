'use client';

import { AthleteCards } from '@/components/catalog/AthleteCards';
import { CatalogFilters } from '@/components/catalog/CatalogFilters';
import { useCatalog } from '@/components/catalog/useCatalog';
import type { AthleteQuery } from '@/lib/catalog';

export function AthletesCatalog() {
  const controls = useCatalog('athletes');
  const filters: AthleteQuery = Object.fromEntries(controls.params);
  return <div className="catalog-people">
    <CatalogFilters controls={controls} />
    <h1>Спортсмены</h1>
    <AthleteCards filters={filters} reset={controls.reset} />
  </div>;
}
