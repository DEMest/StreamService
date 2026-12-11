import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Header } from '@/components/Header';
import type { ApiSchemas } from '@/lib/api';
import { fetchPublicPageData } from '@/lib/server-api';
import { TournamentFeed } from './TournamentFeed';

export const metadata: Metadata = {
  title: 'Турниры',
  description: 'Афиши спортивных турниров, текущие схватки и архив турниров.',
  alternates: { canonical: '/events' },
};

export const dynamic = 'force-dynamic';

export default async function EventsPage() {
  const accessToken = cookies().get('access_token')?.value;
  const live = await fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?mode=live', accessToken);
  const upcoming = live?.items.length === 0
    ? await fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?mode=upcoming', accessToken)
    : undefined;
  return (
    <div className="flex h-dvh flex-col bg-surface-primary text-zinc-200">
      <Header />
      <TournamentFeed initialLive={live} initialUpcoming={upcoming} fetchedAt={Date.now()} />
    </div>
  );
}
