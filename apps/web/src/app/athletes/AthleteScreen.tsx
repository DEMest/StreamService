'use client';

import type { ReactNode } from 'react';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';

export function AthleteScreen({ children, phone }: { children: ReactNode; phone: boolean }) {
  const desktop = useCatalogDesktop(phone);
  return <main className={`liga-catalog catalog-scroll${desktop ? '' : ' catalog-mobile'}`}>
    <div className="catalog-main">{children}</div>
  </main>;
}
