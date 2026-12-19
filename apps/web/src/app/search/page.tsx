import type { Metadata } from 'next';
import { Suspense } from 'react';
import { isPhoneRequest } from '@/lib/phone-request';
import { ViewerLoading } from '@/components/catalog/ViewerLoading';
import { SearchView } from '@/components/SearchView';

/**
 * Поиск по сайту, включая турнирный каталог на десктопе.
 *
 * Страница закрыта от индексации намеренно: результаты поиска — это бесконечный
 * набор адресов с одним и тем же содержимым, поисковики такие страницы считают
 * мусором. При этом сам адрес `/search?q=` остаётся открытым для обхода (в
 * robots.txt он не запрещён) — Google должен иметь возможность зайти по нему и
 * убедиться, что поиск существует, иначе не покажет строку поиска сайта в
 * выдаче (SearchAction в разметке лендинга).
 *
 * `follow` оставлен: со страницы ведут обычные ссылки на трансляции и архив.
 */
export const metadata: Metadata = {
  title: 'Поиск',
  description: 'Поиск турниров, спортсменов, трансляций, организаций и записей матчей на Liga Live.',
  robots: { index: false, follow: true },
};

export default function SearchPage() {
  // useSearchParams внутри требует Suspense — иначе сборка Next.js падает на
  // пререндере этой страницы.
  const phone = isPhoneRequest();
  return (
    <Suspense fallback={phone ? null : <ViewerLoading section="search" />}>
      <SearchView phone={phone} />
    </Suspense>
  );
}
