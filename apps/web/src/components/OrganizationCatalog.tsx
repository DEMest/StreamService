'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, TelevisionSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { API_BASE, type CatalogItem } from '@/lib/types';
import { noun } from '@/lib/catalog';
import { ViewerCollection } from './catalog/ViewerCollection';
import { RecentRecording } from './catalog/RecordingPoster';
import { CoverPhoto } from './catalog/VideoCover';

export function OrganizationCatalog({ liveOnly = false }: { liveOnly?: boolean }) {
  const query = useQuery({
    queryKey: ['catalog'],
    queryFn: ({ signal }) => api.get<CatalogItem[]>('/v1/public/orgs', { signal }),
    refetchInterval: 30_000,
    retry: retryRateLimitedRead,
  });
  const { data } = query;
  const items = liveOnly ? data?.filter(item => item.liveCount > 0) : data;
  const title = liveOnly ? 'Трансляции' : 'Организации';

  return (
    <ViewerCollection title={title} placeholder="Название организации" notice={liveOnly ? 'live' : undefined}
      items={items} query={query} terms={org => `${org.orgName} ${org.orgSlug}`}
      empty={liveOnly ? <NoBroadcasts /> : <div role="status" className="catalog-empty">
        <h2>Организаций пока нет</h2>
        <Link prefetch={false} href="/events" className="catalog-action">К турнирам</Link>
      </div>}>
      {org => <OrganizationPoster org={org} key={org.orgSlug} />}
    </ViewerCollection>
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
