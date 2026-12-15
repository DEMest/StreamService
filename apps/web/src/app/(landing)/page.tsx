import { cookies } from 'next/headers';
import type { ApiSchemas } from '@/lib/api';
import { isPhoneRequest } from '@/lib/phone-request';
import { fetchPublicPageData } from '@/lib/server-api';
import { ContactForm } from '@/components/ContactForm';
import EventsLayout from '../events/layout';
import { renderTournamentFeed } from '../events/renderTournamentFeed';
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
  if (!isPhoneRequest()) {
    const token = cookies().get('access_token')?.value;
    const [events, streams] = await Promise.all([
      homeTournaments(token),
      fetchPublicPageData<ApiSchemas['LiveStreamPageDto']>('streams/live?limit=3', token),
    ]);
    return <Landing><HomeOverview events={events} streams={streams} fetchedAt={Date.now()} /></Landing>;
  }

  return (
    <>
      {/* Фрагмент URL не приходит на сервер. :target открывает старую ссылку ещё до гидратации. */}
      <section id="contact" className="peer mx-auto hidden max-w-[800px] px-6 py-10 target:block">
        <a href="#" className="text-sm text-brand">К турнирам</a>
        <h2 className="mb-6 mt-4 text-2xl font-bold text-white">Подключите вашу организацию</h2>
        <ContactForm />
      </section>
      <div className="peer-target:hidden">
        <EventsLayout>{await renderTournamentFeed()}</EventsLayout>
      </div>
    </>
  );
}
