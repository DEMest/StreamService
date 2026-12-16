import Link from 'next/link';
import { basicDeskUrl } from './dashboard/secretary/secretary';
import { Header } from './Header';
import { Footer } from './Footer';

interface DashboardProps {
  children: React.ReactNode;
  containerClassName?: string;
  // Общий пульт секретаря доступен и личным аккаунтам, у них нет разделов Студии.
  section?: 'streams' | 'events' | 'scoreboard' | 'help';
  eventId?: string;
}

export function DashboardLayout({ children, section, eventId, containerClassName }: DashboardProps) {
  const links = [
    { id: 'streams', href: '/dashboard', title: 'Каналы' },
    { id: 'events', href: '/dashboard/events', title: 'Турниры' },
    { id: 'scoreboard', href: eventId ? basicDeskUrl(eventId) : '/dashboard/scoreboard', title: 'Табло турниров' },
    { id: 'help', href: '/dashboard/help', title: 'Справка' },
  ];
  return (
    <div className="min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header />
      {section && <nav aria-label="Разделы Студии" className="hidden border-b border-zinc-800 lg:block">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 text-sm">
          {links.map(({ id, href, title }) => <Link key={id} href={href} prefetch={false}
            aria-current={section === id ? 'page' : undefined}
            className="border-b-2 border-transparent py-3.5 text-zinc-400 hover:text-white
              aria-[current=page]:border-[#f7d155] aria-[current=page]:font-semibold aria-[current=page]:text-white">
            {title}
          </Link>)}
        </div>
      </nav>}
      <main className={containerClassName ? `mx-auto w-full flex-1 ${containerClassName}` : 'flex-1'}>{children}</main>
      <Footer variant="compact" containerClassName={containerClassName} />
    </div>
  );
}
