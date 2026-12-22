'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead } from '@/lib/api';
import { API_BASE, type CatalogItem } from '@/lib/types';
import { noun } from '@/lib/catalog';
import { ViewerCollection } from './catalog/ViewerCollection';
import { NoBroadcasts } from './afisha/NoBroadcasts';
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
  const title = liveOnly ? 'Эфир' : 'Организации';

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
