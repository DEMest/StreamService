import Link from 'next/link';
import { Header } from './Header';
import { Footer } from './Footer';

interface DashboardProps {
  children: React.ReactNode;
  containerClassName?: string;
  section?: 'streams' | 'events' | 'access' | 'channels';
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
    ];
  return (
    <div className="viewer-page studio-page min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header />
      {section && <nav aria-label="Разделы Студии" className={`studio-container ${delegated && links.length > 1 ? '' : 'hidden lg:block'}`}>
        <div className="catalog-tabs max-lg:gap-4 max-lg:px-4 max-lg:text-sm">
          {links.map(({ id, href, title }) => <Link key={id} href={href} prefetch={false}
            className="max-lg:flex max-lg:min-h-11 max-lg:items-center"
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
