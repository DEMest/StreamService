'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  Archive, Broadcast, Buildings, CalendarBlank, DotsThree, House, MapTrifold, Monitor,
  Question, SignIn, SignOut, UsersThree,
} from '@phosphor-icons/react';
import { FeedbackTrigger } from '@/components/FeedbackButton';
import { MobileSheet } from '@/components/MobileSheet';
import { isAdminPath } from '@/lib/sections';

const tabs = [
  { href: '/', label: 'Главная', Icon: House },
  { href: '/events', label: 'Турниры', Icon: CalendarBlank },
  { href: '/streams', label: 'Эфир', Icon: Broadcast },
  { href: '/archive', label: 'Архив', Icon: Archive },
];

const more = [
  { href: '/map', label: 'Карта турниров', Icon: MapTrifold },
  { href: '/athletes', label: 'Спортсмены', Icon: UsersThree },
  { href: '/organizations', label: 'Организации', Icon: Buildings },
  { href: '/faq', label: 'Вопросы и ответы', Icon: Question },
];

export function TournamentNavigation({ pathname, current, orgSlug, signedIn, logout, feedback }: {
  pathname: string; current: string; orgSlug?: string; signedIn: boolean; logout: () => void; feedback: () => void;
}) {
  const [open, setOpen] = useState(false);
  const admin = isAdminPath(pathname);
  const active = current.endsWith('/multiview') ? '/streams' : '/' + current.split('/')[1];
  const inMore = more.some(item => item.href === active) || active === '/legal' || active === '/login';
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia('(min-width: 1024px)');
    const hide = () => { if (wide.matches) setOpen(false); };
    wide.addEventListener('change', hide);
    return () => wide.removeEventListener('change', hide);
  }, [open]);

  // На служебных доменах нужен обычный переход через nginx и своя сессия.
  function link({ href, label, Icon }: typeof tabs[number]) {
    const selected = href === active;
    const content = <><Icon size={22} weight={selected ? 'fill' : 'regular'} aria-hidden />{label}</>;
    if (admin) return <a key={href} href={href}>{content}</a>;
    return <Link key={href} href={href} prefetch={false} aria-current={selected ? 'page' : undefined}
      onClick={event => {
        if (pathname === href && !window.location.search) event.preventDefault();
        setOpen(false);
      }}>{content}</Link>;
  }

  return <>
    <nav aria-label="Мобильная навигация" data-phone-tabs>
      {tabs.map(link)}
      <button type="button" aria-expanded={open} aria-haspopup="dialog" aria-current={inMore ? 'page' : undefined}
        onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>
        <DotsThree size={24} weight="bold" aria-hidden />Ещё
      </button>
    </nav>
    {open && <MobileSheet title="Ещё" onClose={() => setOpen(false)}>
      <nav className="sheet-links" aria-label="Другие разделы">
        {orgSlug && <Link prefetch={false} href={`/watch/${orgSlug}`} onClick={() => setOpen(false)}>
          <Monitor aria-hidden />Моя страница
        </Link>}
        {more.map(link)}
        {!admin && <FeedbackTrigger variant="menu" onClick={() => { setOpen(false); feedback(); }} />}
        {signedIn ? <button type="button" onClick={() => { setOpen(false); logout(); }}><SignOut aria-hidden />Выйти</button>
          : <Link prefetch={false} href="/login" onClick={() => setOpen(false)}><SignIn aria-hidden />Войти</Link>}
      </nav>
    </MobileSheet>}
  </>;
}
