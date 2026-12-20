import { cookies } from 'next/headers';
import type { ApiSchemas } from '@/lib/api';
import { fetchPublicPageData } from '@/lib/server-api';
import { HomeOverview, Landing } from '../DesktopPages';

export const dynamic = 'force-dynamic';

async function homeTournaments(token?: string) {
  const load = (mode: 'live' | 'upcoming' | 'archive') =>
    fetchPublicPageData<ApiSchemas['EventFeedPageDto']>(`events?mode=${mode}&limit=3`, token);
  const live = await load('live');
  const upcoming = live?.items.length === 0 ? await load('upcoming') : undefined;
  const archive = upcoming?.items.length === 0 ? await load('archive') : undefined;
  return { live, upcoming, archive };
}

export default async function HomePage() {
  const token = cookies().get('access_token')?.value;
  const [events, streams] = await Promise.all([
    homeTournaments(token),
    fetchPublicPageData<ApiSchemas['LiveStreamPageDto']>('streams/live?limit=3', token),
  ]);
  return <Landing><HomeOverview events={events} streams={streams} fetchedAt={Date.now()} /></Landing>;
}
