'use client';

import dynamic from 'next/dynamic';
import { OverviewLoading, ViewerLoading } from '@/components/catalog/ViewerLoading';

// Обе страницы используют framer-motion. Сервер выбирает экран по устройству,
// а клиентская граница оставляет код десктопа вне стартовых чанков телефона.
export const Landing = dynamic(() => import('./(landing)/Landing'), {
  loading: () => <ViewerLoading section="home" />,
});
export const HomeOverview = dynamic(() => import('./(landing)/HomeOverview'), {
  loading: OverviewLoading,
});
export const StreamsCatalog = dynamic(() => import('./streams/StreamsCatalog').then(m => m.StreamsCatalog), {
  loading: () => <ViewerLoading section="streams" />,
});
