'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMeQuery } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { organizerSections, secretarySection, studioEvents } from '@/lib/sections';
import { Brand } from './afisha/Brand';
import { Dock, type DockTab } from './afisha/Dock';
import { Icon } from './afisha/Icon';
import { Footer } from './Footer';
import { studioHref } from './studioHref';

type User = ApiSchemas['CurrentUserDto'];
const events: DockTab = [studioEvents.href, studioEvents.title, 'calendar'];
const channels: DockTab = ['/dashboard/channels', 'Трансляции', 'play'];
const sectionIcons: Record<string, DockTab[2]> = {
  streams: 'play', events: 'calendar', access: 'people', help: 'info',
};
const organization: DockTab[] = organizerSections.map(({ id, href, title }) => [href, title, sectionIcons[id]]);

function sections(me: User | undefined, path: string): DockTab[] {
  if (!me || me.account?.needsConsent || me.account?.needsContextSelection) return [];
  if (me.role === 'org_admin') return organization;
  if (me.role !== 'account') return [];

  const tabs: DockTab[] = [];
  if (me.account?.hasDelegatedEvents) tabs.push(events);
  else if (secretarySection.exact.test(path)) tabs.push([path, 'Пульт', 'grid']);
  if (me.account?.hasDelegatedStreams) tabs.push(channels);
  if (tabs.length === 1) tabs.push(['/profile', 'Профиль', 'user']);
  return tabs;
}

function AccountMenu({ me }: { me?: User }) {
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const client = useQueryClient();
  const router = useRouter();
  const studio = studioHref(me);

  useEffect(() => {
    if (!open || !panel.current) return;
    function outside(event: PointerEvent) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);

  async function logout() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.post('/v1/auth/logout', {});
      client.clear();
      router.push('/login');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return <div ref={panel} className="studio-account"
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
    <button ref={trigger} type="button" aria-label="Меню профиля" aria-expanded={open}
      aria-controls={open ? 'studio-account-menu' : undefined}
      onClick={() => { trigger.current?.focus({ preventScroll: true }); setOpen(!open); }}>
      <Icon name="user" size={25} />
    </button>
    {open && <div className="studio-popup" id="studio-account-menu">
      {me && <strong>{me.role === 'org_admin' ? 'Организатор' : studio ? 'Исполнитель' : 'Профиль'}</strong>}
      <Link prefetch={false} href="/profile"><Icon name="user" />Мой профиль</Link>
      {me?.orgSlug && <Link prefetch={false} href={'/watch/' + encodeURIComponent(me.orgSlug)}>
        <Icon name="play" />Моя страница
      </Link>}
      {studio && <Link prefetch={false} href="/more?tab=covers"><Icon name="art" />Обложки</Link>}
      <Link prefetch={false} href="/more"><Icon name="grid" />Ещё на сайте</Link>
      {me && <button type="button" disabled={busy} onClick={logout}><Icon name="left" />Выйти</button>}
      {failed && <p role="alert">Не удалось выйти. Попробуйте ещё раз.</p>}
    </div>}
  </div>;
}

export function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const profile = useMeQuery(true, 60_000);
  const me = profile.isSuccess ? profile.data : undefined;
  const tabs = sections(me, pathname);
  const active = pathname.startsWith('/dashboard/streams/')
    ? me?.role === 'account' ? channels[0] : '/dashboard'
    : pathname === '/dashboard/scoreboard' ? events[0]
    : tabs.find(([href]) => href === pathname || (href === events[0] && pathname.startsWith(href + '/')))?.[0];

  return <div className="studio-page">
    <header className="af af-header studio-header">
      <div className="topbar">
        <Link href="/" prefetch={false} aria-label="ЛИГА LIVE · На сайт" className="wordmark"><Brand /></Link>
        {active && tabs.some(([href]) => href === active) &&
          <Dock tabs={tabs} pathname={pathname} active={active} label="Разделы Студии" />}
        <div className="studio-tools">
          <Link className="studio-site" prefetch={false} href="/">На сайт <Icon name="arrow" size={16} /></Link>
          <AccountMenu key={pathname} me={me} />
        </div>
      </div>
    </header>
    <main className="studio-container">{children}</main>
    <Footer variant="compact" containerClassName="studio-container" />
  </div>;
}
