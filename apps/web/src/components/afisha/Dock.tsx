'use client';

import Link from 'next/link';
import { Icon, type SymbolName } from './Icon';
import { useDockMotion } from './useDockMotion';

export type DockTab = readonly [href: string, title: string, icon: SymbolName];

export function Dock({ tabs, pathname, active, label }: {
  tabs: readonly DockTab[];
  pathname: string;
  active: string;
  label: string;
}) {
  const { nav, selected, select } = useDockMotion(pathname, active, tabs.map(([href]) => href).join('|'));
  return (
    <div className="af-dock">
      <nav ref={nav} aria-label={label}>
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
  );
}
