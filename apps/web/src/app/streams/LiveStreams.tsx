'use client';

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { VideoCover } from '@/components/catalog/VideoCover';
import { CatalogLoading } from '@/components/catalog/CatalogStates';
import { watchPath } from '@/lib/watch-path';
import { api, type ApiSchemas } from '@/lib/api';

type LivePage = ApiSchemas['LiveStreamPageDto'];

export function LiveCard({ stream, updatedAt }: { stream: ApiSchemas['LiveStreamDto']; updatedAt: number }) {
  const { orgName, orgSlug, streamName, streamSlug, thumbnailUrl } = stream;
  const href = watchPath(orgSlug, streamSlug);
  const title = streamName || streamSlug || orgName;

  return (
    <li className="catalog-poster">
      <Link href={href} prefetch={false}>
        <VideoCover src={thumbnailUrl} retryAt={updatedAt} status="live" />
        <strong>{title}</strong>
        {title !== orgName && <span>{orgName}</span>}
      </Link>
    </li>
  );
}

export function LiveStreams({ initialPage, fetchedAt }: { initialPage?: LivePage; fetchedAt: number }) {
  const live = useInfiniteQuery({
    queryKey: ['public-live-streams'],
    queryFn: ({ pageParam, signal }) => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : '';
      return api.get<LivePage>(`/v1/public/streams/live${query}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    initialData: initialPage ? { pages: [initialPage], pageParams: [null] } : undefined,
    initialDataUpdatedAt: fetchedAt,
    staleTime: 15_000,
    refetchInterval: 15_000,
    retry: 1,
  });
  const streams = live.data?.pages.flatMap(page => page.items) ?? [];

  return (
    <main className="liga-catalog catalog-main flex-1 w-full">
      <div className="catalog-heading viewer-heading"><h1>Эфир</h1></div>
      {live.isPending && (live.isPaused ? <p role="status" className="catalog-note">Ждём подключения к сети…</p>
        : <CatalogLoading compact label="Загружаем эфиры…" />)}
      {live.isSuccess && !streams.length && (
        <div role="status" className="catalog-empty">
          <h2>Сейчас эфиров нет</h2>
          <p>Когда начнётся трансляция, она появится здесь автоматически.</p>
          <Link className="catalog-action" href="/events" prefetch={false}>Смотреть турниры</Link>
        </div>
      )}
      {streams.length > 0 && (
        <ul aria-label="Прямые трансляции" className="catalog-grid">
          {streams.map(stream => (
            <LiveCard key={`${stream.orgSlug}/${stream.streamSlug}`} stream={stream} updatedAt={live.dataUpdatedAt} />
          ))}
        </ul>
      )}
      {(live.hasNextPage || live.isError) && (
        <div className={streams.length ? 'mt-5 text-center' : 'm-auto text-center'}>
          {live.isError && <p role="alert" className="mb-3 catalog-note">Не удалось загрузить эфиры</p>}
          <button type="button" disabled={live.isFetching}
            onClick={() => void (live.hasNextPage && !live.isRefetchError ? live.fetchNextPage() : live.refetch())}
            className="catalog-outline">
            {live.isFetching ? 'Загружаем…' : live.isError ? 'Повторить' : 'Ещё трансляции'}
          </button>
        </div>
      )}
    </main>
  );
}
