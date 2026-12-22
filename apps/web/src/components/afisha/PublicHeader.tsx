'use client';

import Link from 'next/link';
import { useMe } from '@/hooks/useMe';
import { homeForRole, isAdminPath, panelHref } from '@/lib/sections';
import { studioHref } from '../studioHref';
import { Brand, repeatIntro } from './Brand';
import { Icon } from './Icon';
import { useSaved } from './saved';
import { useDockMotion } from './useDockMotion';

const tabs = [
  ['/', 'Афиша', 'home'],
  ['/events', 'Турниры', 'calendar'],
  ['/streams', 'Эфир', 'play'],
  ['/archive', 'Архив', 'archive'],
  ['/athletes', 'Спортсмены', 'people'],
  ['/more', 'Ещё', 'grid'],
] as const;

function activeTab(path: string) {
  if (path.endsWith('/multiview')) return '/streams';
  if (path.startsWith('/watch/'))
    return path.endsWith('/archive') ? '/archive' : path.split('/').length === 3 ? '/more' : '/streams';
  return tabs.find(([href]) => path === href || path.startsWith(href + '/'))?.[0] ?? '/more';
}

export function PublicHeader({ pathname }: { pathname: string }) {
  const active = activeTab(pathname);
  const { nav, selected, select } = useDockMotion(pathname, active);
  const me = useMe();
  const studio = studioHref(me);
  const admin = me && homeForRole(me.role);
  const saved = useSaved();
  return (
    <header className="af af-header">
      <div className="topbar">
        <Link
          href="/"
          prefetch={false}
          aria-label="ЛИГА LIVE"
          className="wordmark"
          onClick={() => {
            if (pathname === '/') repeatIntro();
          }}
        >
          <Brand />
        </Link>
        <div className="spacer" />
        <div className="af-actions">
          {studio ? (
            <Link href={studio} prefetch={false} className="studio-access">
              Студия
            </Link>
          ) : admin && isAdminPath(admin) ? (
            <a href={panelHref(admin)} className="studio-access">
              {me.role === 'ad_manager' ? 'Реклама' : 'Организации'}
            </a>
          ) : null}
          <Link
            href="/search"
            prefetch={false}
            className="head-search"
            aria-label="Поиск"
            title="Поиск"
            aria-current={pathname === '/search' ? 'page' : undefined}
          >
            <Icon name="search" size={23} />
          </Link>
          <Link
            href="/more?tab=saved"
            prefetch={false}
            className={`head-saved${saved.size ? ' has-saved' : ''}`}
            title="Избранное"
            aria-label="Избранное"
          >
            <Icon name="bookmark" size={22} />
          </Link>
        </div>
      </div>
      <div className="af-dock">
        <nav ref={nav} aria-label="Основные разделы">
          <span className="dock-marker" aria-hidden="true" />
          <span className="dock-outgoing" aria-hidden="true" />
          {tabs.map(([href, title, icon]) => (
            <Link
              key={href}
              href={href}
              prefetch={false}
              aria-current={active === href ? 'page' : undefined}
              aria-label={title}
              onClick={(event) => select(event, href)}
              className={`dock-tab${selected === href ? ' active' : ''}`}
            >
              <span className="tab-icon">
                <Icon name={icon} />
              </span>
              <span className="tab-label">
                <span>{title}</span>
              </span>
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
