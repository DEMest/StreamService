'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { homeForRole, isAdminPath, sectionFor } from '@/lib/sections';
import { useMe } from '@/hooks/useMe';
import { TournamentNavigation } from '@/app/events/TournamentNavigation';
import { Brand } from './afisha/Brand';
import { Dock, type DockTab } from './afisha/Dock';
import { Icon } from './afisha/Icon';
import { PublicHeader } from './afisha/PublicHeader';

const tabs: DockTab[] = [
  ['/admin', 'Организации', 'people'],
  ['/admin/requests', 'Заявки', 'edit'],
  ['/admin/feedback', 'Обратная связь', 'info'],
  ['/admin/capacity', 'Ёмкость', 'grid'],
  ['/admin/ads', 'Реклама', 'art'],
];

export function Header() {
  const pathname = usePathname();
  return isAdminPath(pathname)
    ? <AdminHeader pathname={pathname} />
    : <PublicHeader pathname={pathname} />;
}

function AdminHeader({ pathname }: { pathname: string }) {
  const me = useMe();
  const sections = me ? tabs.filter(([path]) => sectionFor(path)?.roles.includes(me.role)) : [];
  const profile = me && sections.length ? homeForRole(me.role) + '/profile' : undefined;

  return (
    <header className="af af-header studio-header admin-header">
      <div className="topbar">
        <a href="/events" aria-label="ЛИГА LIVE · На сайт" className="wordmark"><Brand /></a>
        {sections.length > 1 && sections.some(([href]) => href === pathname) &&
          <Dock tabs={sections} pathname={pathname} active={pathname} label="Разделы кабинета" />}
        <div className="studio-tools">
          {profile && <Link prefetch={false} href={profile} className="admin-profile" aria-label="Профиль">
            <Icon name="user" size={24} />
          </Link>}
          <TournamentNavigation key={pathname} profile={profile} />
        </div>
      </div>
    </header>
  );
}
