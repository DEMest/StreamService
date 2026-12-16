'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Broadcast, MapTrifold } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { tournamentDates } from '@/lib/tournament';
import { useEventPages, type EventPage } from '../events/useEventPages';
import { LiveCard } from '../streams/LiveStreams';

type LivePage = ApiSchemas['LiveStreamPageDto'];

function TournamentRow({ event }: { event: ApiSchemas['EventFeedCardDto'] }) {
  const subtitle = [event.sport, event.city].filter(Boolean).join(' · ');
  return (
    <li>
      <Link href={`/events/${encodeURIComponent(event.id)}`} prefetch={false}
        className="group flex items-center gap-4 rounded-xl px-4 py-4 hover:bg-white/5 focus-visible:outline-[#f7d155]">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300">
            <span className={event.isLive ? 'font-bold text-red-400' : 'text-[#f7d155]'}>
              {event.isLive ? 'Идёт турнир' : event.status === 'finished' ? 'Завершён' : 'Скоро'}
            </span>
            <span aria-hidden>·</span>
            {tournamentDates(event).replace(/[\u00a0\u202f]/g, ' ')}
          </div>
          <h3 className="break-words text-lg font-bold leading-tight tracking-tight text-white">{event.title}</h3>
          {subtitle && <p className="mt-1 break-words text-sm text-zinc-400">{subtitle}</p>}
        </div>
        <ArrowUpRight size={20} className="shrink-0 text-zinc-500 group-hover:text-white" aria-hidden />
      </Link>
    </li>
  );
}

function LoadingState({ label, pending, retry }: { label: string; pending: boolean; retry: () => void }) {
  if (pending) return <p role="status" className="p-4 text-zinc-400">Загружаем {label}…</p>;
  return (
    <p role="alert" className="p-4 text-zinc-300">
      Не удалось загрузить {label}.{' '}
      <button type="button" className="underline underline-offset-4" onClick={retry}>Повторить</button>
    </p>
  );
}

export default function HomeOverview({ events, streams, fetchedAt }: {
  events: { live?: EventPage; upcoming?: EventPage; archive?: EventPage };
  streams?: LivePage;
  fetchedAt: number;
}) {
  const current = useEventPages({ mode: 'live', limit: 3 }, true, fetchedAt, events.live);
  const showUpcoming = current.data?.pages[0].items.length === 0;
  const upcoming = useEventPages({ mode: 'upcoming', limit: 3 }, showUpcoming, fetchedAt, events.upcoming);
  const showArchive = showUpcoming && upcoming.data?.pages[0].items.length === 0;
  const archive = useEventPages({ mode: 'archive', limit: 3 }, showArchive, fetchedAt, events.archive);
  const tournaments = showArchive ? archive : showUpcoming ? upcoming : current;
  const recent = tournaments.data?.pages[0]?.items;
  const live = useQuery({
    queryKey: ['public-live-streams', 'home'],
    queryFn: ({ signal }) => api.get<LivePage>('/v1/public/streams/live?limit=3', { signal }),
    initialData: streams,
    initialDataUpdatedAt: fetchedAt,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: retryRateLimitedRead,
  });

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-12 pt-6 sm:px-6 lg:pt-10">
      <div className="relative isolate grid items-center gap-8 overflow-hidden rounded-3xl border border-white/10
        bg-[#191416] p-5 sm:p-8 lg:grid-cols-[1fr_1.1fr] lg:gap-10 xl:p-12">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10
          bg-[radial-gradient(ellipse_at_55%_0%,#71332b,transparent_72%)]" />
        <div aria-hidden className="pointer-events-none absolute -top-1/4 left-[37%] -z-10 aspect-square w-[60%]
          rounded-full border border-orange-200/20 shadow-[0_0_0_4rem_#ffccaa09,0_0_0_8rem_#ffccaa06]" />
        <div>
          <p className="mb-5 flex items-center gap-2 text-xs font-bold tracking-widest text-orange-100">
            <span aria-hidden className="h-1 w-7 rounded-full bg-[#f7d155]" /> ЛИГА ЛАЙВ
          </p>
          <h1 className="text-4xl font-bold leading-[1.05] tracking-tight text-white sm:text-5xl xl:text-6xl">
            Прямые трансляции и записи турниров
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-zinc-300">
            Найдите спортсмена, следите за счётом на коврах и пересматривайте схватки.
          </p>
          <div className="mt-7 flex flex-wrap gap-3 text-sm font-bold">
            <Link prefetch={false} href="/events"
              className="flex items-center gap-3 rounded-xl bg-[#f7d155] px-5 py-3.5 text-zinc-950 hover:bg-yellow-200">
              Все турниры <ArrowRight size={18} weight="bold" aria-hidden />
            </Link>
            <Link prefetch={false} href="/archive"
              className="rounded-xl border border-white/25 bg-black/20 px-5 py-3.5 text-white hover:bg-white/10">
              Архив записей
            </Link>
          </div>
        </div>
        <section className="min-w-0 rounded-2xl border border-white/10 bg-zinc-950/85 px-2 py-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
            <h2 className="text-xl font-bold tracking-tight text-white">Турниры</h2>
            <Link prefetch={false} href="/map"
              className="inline-flex items-center gap-1.5 rounded-lg text-sm text-zinc-300 hover:text-white">
              <MapTrifold size={18} aria-hidden /> На карте
            </Link>
          </div>
          {!recent ? (
            <LoadingState label="турниры" pending={tournaments.isPending} retry={() => void tournaments.refetch()} />
          ) : recent.length ? (
            <ul className="divide-y divide-white/10">
              {recent.map(event => <TournamentRow event={event} key={event.id} />)}
            </ul>
          ) : <p role="status" className="p-4 text-zinc-300">Пока нет турниров</p>}
        </section>
      </div>
      <section className="mt-9">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
            <Broadcast weight="fill" className="text-brand" size={24} aria-hidden /> Прямой эфир
          </h2>
          <Link prefetch={false} href="/streams"
            className="flex items-center gap-2 text-sm font-semibold text-zinc-300 hover:text-white">
            Все трансляции <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
        {!live.data ? (
          <LoadingState label="эфиры" pending={live.isPending} retry={() => void live.refetch()} />
        ) : live.data.items.length ? (
          <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {live.data.items.map(stream => (
              <LiveCard key={`${stream.orgSlug}/${stream.streamSlug}`} stream={stream} updatedAt={live.dataUpdatedAt} />
            ))}
          </ul>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10
            bg-surface-elevated px-6 py-5">
            <p role="status" className="text-zinc-300">Сейчас эфиров нет</p>
            <Link href="/organizations" prefetch={false} className="text-sm font-semibold text-white hover:underline">
              Открыть страницы организаций
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
