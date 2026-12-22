import { cookies } from 'next/headers';
import type { ApiSchemas } from '@/lib/api';
import type { ArchiveFeedItem } from '@/lib/types';
import { fetchPublicPageData } from '@/lib/server-api';
import { HomeOverview, Landing } from '../DesktopPages';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const token = cookies().get('access_token')?.value;
  const [events, streams, archive] = await Promise.all([
    fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?catalog=world&source=local&limit=16', token),
    fetchPublicPageData<ApiSchemas['LiveStreamPageDto']>('streams/live?limit=3', token),
    fetchPublicPageData<ArchiveFeedItem[]>('broadcasts'),
  ]);
  return <Landing>
    <HomeOverview events={events} streams={streams} archive={archive?.filter(item => item.recording)} fetchedAt={Date.now()} />
  </Landing>;
}
