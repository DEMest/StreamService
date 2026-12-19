import { cookies } from 'next/headers';
import type { ApiSchemas } from '@/lib/api';
import { isPhoneRequest } from '@/lib/phone-request';
import { fetchPublicPageData } from '@/lib/server-api';
import { renderTournamentFeed } from './renderTournamentFeed';
import { EventsCatalog } from './EventsCatalog';
import type { Metadata } from 'next';
import { DEFAULT_OG_IMAGE } from '@/lib/seo';

const description = 'Афиши спортивных турниров, текущие схватки и архив турниров.';

export const metadata: Metadata = {
  title: 'Турниры',
  description,
  alternates: { canonical: '/events' },
  openGraph: { type: 'website', title: 'Турниры', description, url: '/events', images: [DEFAULT_OG_IMAGE] },
};

export const dynamic = 'force-dynamic';

export default async function EventsPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  if (isPhoneRequest()) return renderTournamentFeed();
  const token = cookies().get('access_token')?.value;
  const first = Object.keys(searchParams).length ? undefined
    : await fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?catalog=world&limit=16', token);
  return <EventsCatalog initial={first} fetchedAt={Date.now()} />;
}
