import { headers } from 'next/headers';
import { ContactForm } from '@/components/ContactForm';
import EventsLayout from '../events/layout';
import { renderTournamentFeed } from '../events/renderTournamentFeed';
import Landing from './Landing';

export const dynamic = 'force-dynamic';

function isPhone() {
  const request = headers();
  const mobile = request.get('sec-ch-ua-mobile');
  if (mobile === '?1' || mobile === '?0') return mobile === '?1';

  // Safari и Firefox могут не прислать Client Hints. У iPad тоже встречается Mobile.
  const agent = request.get('user-agent') ?? '';
  return /\b(iPhone|iPod|Windows Phone)\b|\bAndroid\b.*\bMobile\b/i.test(agent);
}

export default async function HomePage() {
  if (!isPhone()) return <Landing />;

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
