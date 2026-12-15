'use client';

import dynamic from 'next/dynamic';

// Обе страницы используют framer-motion. Сервер выбирает экран по устройству,
// а клиентская граница оставляет код десктопа вне стартовых чанков телефона.
export const Landing = dynamic(() => import('./(landing)/Landing'));
export const HomeOverview = dynamic(() => import('./(landing)/HomeOverview'));
export const StreamsCatalog = dynamic(() => import('./streams/StreamsCatalog').then(m => m.StreamsCatalog));
