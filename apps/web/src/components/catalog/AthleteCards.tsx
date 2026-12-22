'use client';

import { useCatalogReturn } from './CatalogReturn';

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PlayCircle } from '@phosphor-icons/react';
import { AthleteAvatar } from '@/components/AthleteFace';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { athletePath, flag, pageCoverage, uniqueItems, type AthleteQuery } from '@/lib/catalog';
import { CatalogEmpty, CatalogError, CatalogLoading, MoreResults } from './CatalogStates';
import { Coverage } from './CatalogStatus';

type Card = ApiSchemas['AthleteCardDto'];

export function AthleteCard({ athlete }: { athlete: Card }) {
  const country = [flag(athlete.countryCode), athlete.country].filter(Boolean).join(' ');
  const info = [athlete.disciplines.join(', ') || athlete.sports.join(', '), athlete.weightClasses.join(', ')].filter(Boolean);
  return <Link className="catalog-athlete" prefetch={false} href={athletePath(athlete.id)}>
    <AthleteAvatar athlete={athlete} className="catalog-avatar" />
    <div>
      <strong>{athlete.lastName} {athlete.firstName}</strong>
      {(country || athlete.school) && <p>{[country, athlete.school].filter(Boolean).join(' · ')}</p>}
      {info.length > 0 && <p>{info.join(' · ')}</p>}
      {(athlete.rank || athlete.hasRecordings) && <div className="catalog-athlete-badges">
        {athlete.rank && <span>№ {athlete.rank} в мире</span>}
        {athlete.hasRecordings && <span><PlayCircle weight="fill" aria-hidden />Есть записи</span>}
      </div>}
    </div>
  </Link>;
}

export function AthleteCards({ filters, reset }: { filters: AthleteQuery; reset?: () => void }) {
  const params = new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== undefined).map(([k,v]) => [k, String(v)]));
  const result = useInfiniteQuery({
    queryKey: ['athlete-catalog', params.toString()],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams(params);
      if (pageParam) query.set('cursor', pageParam);
      return api.get<ApiSchemas['AthleteCatalogPageDto']>(`/v1/public/athletes?${query}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextCursor,
    retry: retryRateLimitedRead,
    staleTime: 30_000,
    refetchInterval: query => reset && !params.size && query.state.data?.pages[0]?.items.length === 0 ? 60_000 : false,
  });
  const list = useCatalogReturn('/athletes', !result.isPending);
  const items = uniqueItems(result.data?.pages);
  const coverage = pageCoverage(result.data?.pages);
  const disabled = filters.source && coverage && !coverage.enabled.includes(filters.source);
  if (result.isPending) return <CatalogLoading compact label="Загружаем спортсменов…" />;
  if (result.isError && !items.length) return <CatalogError retry={() => void result.refetch()} reset={reset} />;
  return <>
    <Coverage data={coverage} />
    {!filters.q && !filters.eventId && !filters.recordings && filters.source !== 'local' && coverage?.enabled.includes('uww') &&
      <p className="catalog-coverage">Международная подборка включает взрослые рейтинги по вольной, греко-римской и женской борьбе.
        Для поиска вне рейтингов введите имя или фамилию.</p>}
    {!items.length && !result.hasNextPage && (reset ? <CatalogEmpty kind="athletes" filtered={params.size > 0}
      disabled={disabled} reset={reset} /> : <p className="catalog-note">Состав пока не опубликован.</p>)}
    {!items.length && result.hasNextPage && <p role="status" className="catalog-note">В этой части списка совпадений нет. Продолжите поиск.</p>}
    <div className="catalog-grid" {...list}>{items.map(athlete => <AthleteCard key={athlete.id} athlete={athlete} />)}</div>
    {result.hasNextPage && <MoreResults pending={result.isFetchingNextPage} failed={result.isFetchNextPageError}
      next={() => void result.fetchNextPage()} />}
  </>;
}
