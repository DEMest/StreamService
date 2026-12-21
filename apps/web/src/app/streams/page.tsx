import { cookies } from 'next/headers';
import { Header } from '@/components/Header';
import type { ApiSchemas } from '@/lib/api';
import { isPhoneRequest } from '@/lib/phone-request';
import { fetchPublicPageData } from '@/lib/server-api';
import { LiveStreams } from './LiveStreams';
import { StreamsCatalog } from '../DesktopPages';

export const dynamic = 'force-dynamic';

export default async function StreamsPage() {
  if (!isPhoneRequest()) return <StreamsCatalog />;

  const accessToken = cookies().get('access_token')?.value;
  const initialPage = await fetchPublicPageData<ApiSchemas['LiveStreamPageDto']>('streams/live', accessToken);
  return (
    <div className="viewer-page flex min-h-dvh flex-col">
      <Header />
      <LiveStreams initialPage={initialPage} fetchedAt={Date.now()} />
    </div>
  );
}
