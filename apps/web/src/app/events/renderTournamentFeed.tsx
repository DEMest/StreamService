import { cookies } from 'next/headers';
import type { ApiSchemas } from '@/lib/api';
import { isPhoneRequest } from '@/lib/phone-request';
import { fetchPublicPageData } from '@/lib/server-api';
import { TournamentFeed } from './TournamentFeed';

export async function renderTournamentFeed() {
  const accessToken = cookies().get('access_token')?.value;
  const live = await fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?mode=live', accessToken);
  const upcoming = live?.items.length === 0
    ? await fetchPublicPageData<ApiSchemas['EventFeedPageDto']>('events?mode=upcoming', accessToken)
    : undefined;
  return <TournamentFeed phone={isPhoneRequest()} initialLive={live} initialUpcoming={upcoming} fetchedAt={Date.now()} />;
}
