'use client';

import dynamic from 'next/dynamic';
import { OverviewLoading, ViewerLoading } from '@/components/catalog/ViewerLoading';

// Скелетон остаётся видимым до загрузки модуля страницы.
export const Landing = dynamic(() => import('./(landing)/Landing'), {
  loading: () => <ViewerLoading section="home" />,
});
export const HomeOverview = dynamic(() => import('./(landing)/HomeOverview'), {
  loading: OverviewLoading,
});
export const StreamsCatalog = dynamic(() => import('./streams/StreamsCatalog').then(m => m.StreamsCatalog), {
  loading: () => <ViewerLoading section="streams" />,
});
