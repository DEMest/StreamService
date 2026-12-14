import { isPhoneRequest } from '@/lib/phone-request';
import { ContactForm } from '@/components/ContactForm';
import EventsLayout from '../events/layout';
import { renderTournamentFeed } from '../events/renderTournamentFeed';
import { Landing } from '../DesktopPages';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  if (!isPhoneRequest()) return <Landing />;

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
