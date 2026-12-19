import { isPhoneRequest } from '@/lib/phone-request';
import { fetchPublicPageData } from '@/lib/server-api';
import type { ArchiveFeedItem } from '@/lib/types';
import { ArchiveFeed } from './ArchiveFeed';

export const dynamic = 'force-dynamic';

export default async function ArchivePage() {
  const items = await fetchPublicPageData<ArchiveFeedItem[]>('broadcasts');
  return <ArchiveFeed phone={isPhoneRequest()} initialItems={items?.filter((item) => item.recording)} />;
}
