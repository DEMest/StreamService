import Link from 'next/link';
import { basicDeskUrl } from './dashboard/secretary/secretary';
import { Header } from './Header';
import { Footer } from './Footer';

interface DashboardProps {
  children: React.ReactNode;
  containerClassName?: string;
  // Общий пульт секретаря доступен и личным аккаунтам, у них нет разделов Студии.
  section?: 'streams' | 'events' | 'scoreboard';
  eventId?: string;
}

export function DashboardLayout({ children, section, eventId, containerClassName }: DashboardProps) {
  const links = [
    { id: 'streams', href: '/dashboard', title: 'Каналы' },
    { id: 'events', href: '/dashboard/events', title: 'Турниры' },
    { id: 'scoreboard', href: eventId ? basicDeskUrl(eventId) : '/dashboard/scoreboard', title: 'Табло турниров' },
  ];
  return (
    <div className="viewer-page studio-page min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header />
      {section && <nav aria-label="Разделы Студии" className="studio-container hidden lg:block">
        <div className="catalog-tabs">
          {links.map(({ id, href, title }) => <Link key={id} href={href} prefetch={false}
            aria-current={section === id ? 'page' : undefined}>
            {title}
          </Link>)}
        </div>
      </nav>}
      <main className={containerClassName ? `studio-container mx-auto w-full flex-1 ${containerClassName}` : 'studio-container flex-1'}>{children}</main>
      <Footer variant="compact" containerClassName={containerClassName} />
    </div>
  );
}
