'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Broadcast, Play } from '@phosphor-icons/react';
import { api, type ApiSchemas } from '@/lib/api';

type LivePage = ApiSchemas['LiveStreamPageDto'];

export function LiveCard({ stream, updatedAt }: { stream: ApiSchemas['LiveStreamDto']; updatedAt: number }) {
  const { orgName, orgSlug, streamName, streamSlug, thumbnailUrl } = stream;
  // В начале эфира первый кадр может ещё не быть готов. Повторяем при обновлении списка.
  const [failedAt, setFailedAt] = useState<number>();
  const org = `/watch/${encodeURIComponent(orgSlug)}`;
  const href = streamSlug ? `${org}/${encodeURIComponent(streamSlug)}` : org;
  const title = streamName || streamSlug || orgName;

  return (
    <li>
      <Link href={href} prefetch={false}
        className="block overflow-hidden rounded-2xl bg-surface-elevated ring-1 ring-white/10 active:opacity-80">
        <div className="relative grid aspect-video place-items-center bg-gradient-to-br from-zinc-800 to-zinc-950">
          <Broadcast aria-hidden className="absolute right-4 bottom-4 text-white/5" size={112} weight="duotone" />
          {thumbnailUrl && failedAt !== updatedAt && (
            <img src={thumbnailUrl} alt="" loading="lazy" onError={() => setFailedAt(updatedAt)}
              ref={image => {
                // Картинка из серверного HTML могла не загрузиться до гидратации.
                if (image?.complete && !image.naturalWidth) setFailedAt(updatedAt);
              }}
              className="absolute inset-0 size-full object-cover" />
          )}
          <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-md bg-red-700 px-2 py-1 text-[11px] font-bold text-white">
            <span className="size-1.5 rounded-full bg-white" />В ЭФИРЕ
          </span>
          <span className="relative grid size-12 place-items-center rounded-full bg-black/60 text-white">
            <Play size={22} weight="fill" aria-hidden />
          </span>
        </div>
        <div className="px-4 py-3">
          <h2 className="break-words font-semibold text-white">{title}</h2>
          {title !== orgName && <p className="mt-1 break-words text-sm text-zinc-400">{orgName}</p>}
        </div>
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
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-5 py-6">
      <div className="mb-3 flex items-center gap-2 text-xs font-bold tracking-widest">
        <span className="h-1.5 w-7 rounded-full bg-[#f7d155]" /> ЛИГА ЛАЙВ
      </div>
      <h1 className="mb-5 text-3xl font-bold text-white">Эфир</h1>
      {live.isPending && <p role="status" className="m-auto text-sm text-zinc-300">Загружаем эфиры…</p>}
      {live.isSuccess && !streams.length && (
        <div role="status" className="m-auto flex max-w-xs flex-col items-center pb-10 text-center">
          <div className="mb-5 grid size-20 place-items-center rounded-full bg-[#f7d155]/10 text-[#f7d155]">
            <Broadcast size={42} aria-hidden />
          </div>
          <p className="text-xl font-bold text-white">Сейчас эфиров нет</p>
          <p className="mt-2 text-sm leading-5 text-zinc-400">Когда начнётся трансляция, она появится здесь автоматически.</p>
        </div>
      )}
      {streams.length > 0 && (
        <ul aria-label="Прямые трансляции" className="grid gap-5 sm:grid-cols-2">
          {streams.map(stream => (
            <LiveCard key={`${stream.orgSlug}/${stream.streamSlug}`} stream={stream} updatedAt={live.dataUpdatedAt} />
          ))}
        </ul>
      )}
      {(live.hasNextPage || live.isError) && (
        <div className={streams.length ? 'mt-5 text-center' : 'm-auto text-center'}>
          {live.isError && <p role="alert" className="mb-3 text-zinc-300">Не удалось загрузить эфиры</p>}
          <button type="button" disabled={live.isFetching}
            onClick={() => void (live.hasNextPage && !live.isRefetchError ? live.fetchNextPage() : live.refetch())}
            className="min-h-11 rounded-xl bg-surface-elevated px-6 text-sm font-semibold text-white disabled:opacity-60">
            {live.isFetching ? 'Загружаем…' : live.isError ? 'Повторить' : 'Ещё трансляции'}
          </button>
        </div>
      )}
    </main>
  );
}
