import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ViewerLoading } from '@/components/catalog/ViewerLoading';
import { isPhoneRequest } from '@/lib/phone-request';
import { DEFAULT_OG_IMAGE } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Архив трансляций',
  description:
    'Записи прошедших матчей и мероприятий: полный архив трансляций Liga Live с возможностью смотреть в любое время.',
  alternates: { canonical: '/archive' },
  openGraph: {
    // Обязателен для Telegram — см. пояснение в app/streams/layout.tsx.
    type: 'website',
    title: 'Архив трансляций',
    description: 'Записи прошедших матчей и мероприятий.',
    url: '/archive',
    images: [DEFAULT_OG_IMAGE],
  },
};

export default function ArchiveLayout({ children }: { children: React.ReactNode }) {
  return isPhoneRequest() ? <>{children}</> : (
    <Suspense fallback={<ViewerLoading section="archive" />}>{children}</Suspense>
  );
}
