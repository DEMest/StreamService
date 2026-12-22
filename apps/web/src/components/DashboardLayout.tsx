import Link from 'next/link';
import { Header } from './Header';
import { Footer } from './Footer';

interface DashboardProps {
  children: React.ReactNode;
  containerClassName?: string;
  section?: 'streams' | 'events' | 'access' | 'channels' | 'help';
  delegated?: boolean;
  hasDelegatedStreams?: boolean;
}

export function DashboardLayout({ children, section, delegated, hasDelegatedStreams, containerClassName }: DashboardProps) {
  const events = { id: 'events', href: '/dashboard/events', title: 'Турниры' };
  const channels = { id: 'channels', href: '/dashboard/channels', title: 'Трансляции' };
  const links = delegated
    ? (hasDelegatedStreams || section === 'channels' ? [events, channels] : [events])
    : [
      { id: 'streams', href: '/dashboard', title: 'Каналы' },
      events,
      { id: 'access', href: '/dashboard/access', title: 'Доступы' },
      { id: 'help', href: '/dashboard/help', title: 'Справка' },
    ];
  return (
    <div className="viewer-page studio-page min-h-[100dvh] flex flex-col bg-studio-panel text-studio-body">
      <Header />
      <main className={containerClassName ? `studio-container mx-auto w-full flex-1 ${containerClassName}` : 'studio-container flex-1'}>
        {section && <nav aria-label="Разделы Студии" className="studio-sections">
          <div className="catalog-tabs">
            {links.map(({ id, href, title }) => <Link key={id} href={href} prefetch={false}
              aria-current={section === id ? 'page' : undefined}>
              {title}
            </Link>)}
          </div>
        </nav>}
        {children}
      </main>
      <Footer variant="compact" containerClassName={containerClassName} />
    </div>
  );
}
