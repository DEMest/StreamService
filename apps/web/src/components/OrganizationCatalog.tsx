'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Broadcast, Buildings, TelevisionSimple } from '@phosphor-icons/react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { cardFadeUp, staggerContainer } from '@/lib/motion';
import { API_BASE, type CatalogItem } from '@/lib/types';
import { noun } from '@/lib/catalog';
import { useCatalogDesktop } from './catalog/useCatalog';
import { ViewerCollection } from './catalog/ViewerCollection';
import { RecentRecording } from './catalog/RecordingPoster';
import { CoverPhoto } from './catalog/VideoCover';
import { AdCatalogBanner } from './AdCatalogBanner';
import { Footer } from './Footer';
import { Header } from './Header';
import { OrgCard, SkeletonCard } from './OrgCard';
import { ServiceNotice } from './ServiceNotice';

const grid = 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

export function OrganizationCatalog({ liveOnly = false, phone = false }: { liveOnly?: boolean; phone?: boolean }) {
  const desktop = useCatalogDesktop(phone);
  const query = useQuery({
    queryKey: ['catalog'],
    queryFn: ({ signal }) => api.get<CatalogItem[]>('/v1/public/orgs', { signal }),
    refetchInterval: 30_000,
    retry: retryRateLimitedRead,
  });
  const { data, isLoading, isPaused, isError, refetch } = query;
  const items = liveOnly ? data?.filter(item => item.liveCount > 0) : data;
  const title = liveOnly ? 'Трансляции' : 'Организации';
  const EmptyIcon = liveOnly ? TelevisionSimple : Buildings;

  if (desktop) return (
    <ViewerCollection title={title} placeholder="Название организации" notice={liveOnly ? 'live' : undefined}
      items={items} query={query} terms={org => `${org.orgName} ${org.orgSlug}`}
      empty={liveOnly ? <NoBroadcasts /> : <div role="status" className="catalog-empty">
        <h2>Организаций пока нет</h2>
        <Link prefetch={false} href="/events" className="catalog-action">К турнирам</Link>
      </div>}>
      {org => <OrganizationPoster org={org} key={org.orgSlug} />}
    </ViewerCollection>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-surface-primary text-zinc-200">
      <Header phone={phone} />
      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-8 sm:px-6">
        {liveOnly && <ServiceNotice showArchiveLink />}
        <h1 className="mb-5 flex items-center gap-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          {liveOnly && <Broadcast size={24} weight="fill" className="text-brand" aria-hidden />}
          {title}
        </h1>
        <AdCatalogBanner />
        {isPaused && !items && <p role="status" className="py-12 text-center">Ждём подключения к сети…</p>}
        {isLoading && (
          <div className={grid} role="status">
            <span className="sr-only">{liveOnly ? 'Загружаем трансляции…' : 'Загружаем организации…'}</span>
            {Array.from({ length: 4 }, (_, i) => <SkeletonCard key={i} />)}
          </div>
        )}
        {isError && !items && (
          <div role="alert" className="rounded-2xl border border-white/10 bg-surface-elevated py-16 text-center">
            <p>{liveOnly ? 'Не удалось загрузить трансляции' : 'Не удалось загрузить организации'}</p>
            <button type="button" onClick={() => void refetch()}
              className="mt-4 min-h-11 rounded-xl bg-zinc-100 px-5 text-sm font-bold text-zinc-950 hover:bg-white">
              Повторить
            </button>
          </div>
        )}
        {items?.length === 0 && (
          <div role="status" className="flex flex-col items-center gap-3 rounded-2xl border border-white/10
            bg-surface-elevated px-4 py-20 text-center">
            <EmptyIcon size={40} className="text-zinc-400" aria-hidden />
            <p className="text-lg font-semibold">{liveOnly ? 'Сейчас нет активных трансляций' : 'Организаций пока нет'}</p>
            {liveOnly && <Link prefetch={false} href="/archive"
              className="rounded-xl bg-zinc-100 px-5 py-3 text-sm font-bold text-zinc-950 hover:bg-white">
              Посмотреть записи
            </Link>}
          </div>
        )}
        {items && items.length > 0 && (
          <motion.div initial="hidden" animate="visible" variants={staggerContainer} className={grid}>
            {items.map(item => (
              <motion.div key={item.orgSlug} variants={cardFadeUp} className="min-w-0">
                <OrgCard org={item} />
              </motion.div>
            ))}
          </motion.div>
        )}
      </main>
      <Footer />
    </div>
  );
}

function NoBroadcasts() {
  return <section className="catalog-lead viewer-lead" aria-live="polite">
    <div>
      <p className="catalog-kicker">Liga Live</p>
      <h2 className="catalog-title" data-long="true">Сейчас нет активных трансляций</h2>
      <p className="catalog-meta">Здесь появятся прямые эфиры. Пока можно пересмотреть прошедшие соревнования.</p>
      <div className="catalog-buttons">
        <Link prefetch={false} href="/archive" className="catalog-action">
          Посмотреть записи <ArrowRight weight="bold" aria-hidden />
        </Link>
        <Link prefetch={false} href="/events" className="catalog-outline">К турнирам</Link>
      </div>
    </div>
    <RecentRecording fallback={<div className="catalog-art" aria-hidden><TelevisionSimple size="22%" weight="light" /></div>} />
  </section>;
}

function OrganizationPoster({ org }: { org: CatalogItem }) {
  const { orgName, orgSlug, liveCount } = org;
  return <article className="catalog-poster viewer-organization">
    <Link href={`/watch/${orgSlug}`} prefetch={false}>
      <span className="catalog-media">
        <CoverPhoto src={org.hasImage ? `${API_BASE}/v1/public/orgs/${orgSlug}/image` : null}
          fallback={<span className="catalog-art" aria-hidden>
            <span>{(orgName.trim() || orgSlug).charAt(0)}</span>
          </span>} />
        {liveCount > 0 && <span className="catalog-stamp" data-status="broadcasting">
          <span className="catalog-air-dot" aria-hidden />В эфире
        </span>}
      </span>
      <strong>{orgName}<ArrowUpRight aria-hidden /></strong>
      <span>{liveCount > 0 ? noun(liveCount, ['активная трансляция', 'активные трансляции', 'активных трансляций'])
        : 'Трансляции и записи'}</span>
    </Link>
  </article>;
}
