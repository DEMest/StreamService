import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ViewerLoading } from '@/components/catalog/ViewerLoading';
import { isPhoneRequest } from '@/lib/phone-request';

/**
 * Отдельная группа лендинга задаёт canonical и экран ожидания. Корневой
 * `app/layout.tsx` — общий для ВСЕХ страниц, и заданный там canonical
 * унаследовали бы разделы, которые своего canonical не выставили (в том числе
 * 404 и страницы кабинета). Canonical «эта страница — главная» на чужом
 * адресе — прямой способ выкинуть её из индекса.
 */
export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return isPhoneRequest() ? <>{children}</> : (
    <Suspense fallback={<ViewerLoading section="home" />}>{children}</Suspense>
  );
}
