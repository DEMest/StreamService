'use client';

import { useEffect, useId, useRef, useState, type ReactNode, type Touch, type TouchEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BracketsSquare, Broadcast, CalendarDots, ChartBar, FilmStrip, House, List, Medal, Sword, Users, X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath } from '@/lib/catalog';
import { returnFromReplay } from '@/lib/replay-navigation';
import { labels, sectionHref, sections, type Section } from '@/lib/tournament-sections';
import styles from './TournamentMenu.module.css';

type Detail = ApiSchemas['EventDetailDto'];
const icons = {
  overview: House, broadcasts: Broadcast, schedule: CalendarDots, participants: Users, matches: Sword,
  brackets: BracketsSquare, results: ChartBar, medals: Medal, recordings: FilmStrip,
};
type MenuOptions = {
  desktop: boolean;
  enabled?: boolean;
  section: Section;
  fallbackBack?: ReactNode;
  status?: ReactNode;
  select?: (section: Section) => void;
};

function MenuItems({ event, section, select, close, expanded, live }: {
  event: Detail; close: () => void; expanded: boolean; live: number;
} & Pick<MenuOptions, 'section' | 'select'>) {
  // Видео загружается независимо от метаданных каталога. В самом каталоге они уже есть.
  const detail = useQuery({
    queryKey: ['public-event', event.id, 'world'],
    queryFn: ({ signal }) => api.get<Detail>(`/v1/public${eventPath(event.id)}?catalog=world`, { signal }),
    enabled: expanded && !event.catalog,
    refetchInterval: expanded && !event.catalog && event.isLive ? 15_000 : false,
    staleTime: 10_000, retry: retryRateLimitedRead,
  });
  const info = event.catalog ?? detail.data?.catalog;
  const tabs: Section[] = info ? sections({ ...info, liveCount: live }) : ['overview', section];
  return <nav className={styles.items} aria-label="Разделы турнира">
    {tabs.map(key => {
      const current = section === key;
      const Icon = icons[key];
      const count = key === 'broadcasts' ? live : key === 'recordings' ? info?.recordingCount : undefined;
      const content = <><Icon size={19} aria-hidden />{labels[key]}{!!count && <span>{count}</span>}</>;
      const local = select ? key !== 'broadcasts' : current && key === 'broadcasts';
      return local
        ? <button type="button" key={key} aria-current={current ? 'page' : undefined}
            onClick={() => { close(); if (!current) select?.(key); }}>{content}</button>
        : <Link key={key} prefetch={false} replace href={sectionHref(event.id, key)} onClick={close}
            aria-current={current ? 'page' : undefined}>{content}</Link>;
    })}
    {!info && (detail.isError
      ? <button type="button" onClick={() => void detail.refetch()}>Загрузить разделы повторно</button>
      : <span role="status">Загружаем разделы…</span>)}
  </nav>;
}

export function useTournamentMenu(event: Detail | undefined, {
  desktop, enabled = true, section, fallbackBack, status, select,
}: MenuOptions) {
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const start = useRef<Touch>();
  const id = useId();
  const visible = enabled && !!event;
  function close() {
    if (!open) return;
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!visible || desktop) {
      setOpen(false);
      return;
    }
    if (!open) return;
    const dialog = drawer.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [visible, open, desktop]);

  // Жест начинается на шапке или у левого края. У шкалы, записей и чата свои жесты.
  const gestures = !visible || desktop ? undefined : {
    onTouchStart(e: TouchEvent) {
      const point = e.touches[0];
      const target = e.target as Element;
      start.current = e.touches.length === 1 && (open || bar.current?.contains(target) ||
        (point.clientX <= 96 && target.closest('[data-menu-swipe]') &&
          !target.closest('.player-controls, [data-bout-recording], input, select, textarea, .catalog-bracket, .catalog-table')))
        ? point : undefined;
    },
    onTouchCancel() { start.current = undefined; },
    onTouchEnd(e: TouchEvent) {
      const from = start.current;
      start.current = undefined;
      if (!from || e.defaultPrevented || e.touches.length || e.changedTouches.length !== 1) return;
      const to = e.changedTouches[0];
      const dx = (to.clientX - from.clientX) * (open ? -1 : 1);
      if (dx < 55 || dx < Math.abs(to.clientY - from.clientY) * 1.5) return;
      if (open) close();
      else setOpen(true);
    },
  };
  const expanded = desktop ? !collapsed : open;
  const live = visible ? event.catalog?.liveCount ?? event.venues.filter(v => v.hlsUrl).length : 0;
  const items = visible && (desktop || open) &&
    <MenuItems event={event} section={section} select={select} close={close} expanded={expanded} live={live} />;
  return {
    gestures,
    toolbar: visible && <header ref={bar} className={styles.bar}>
      <button type="button" ref={trigger} className={styles.trigger} aria-label="Разделы турнира"
        title={desktop && expanded ? 'Свернуть разделы' : 'Разделы турнира'}
        aria-controls={items ? id : undefined} aria-expanded={expanded} aria-haspopup={desktop ? undefined : 'dialog'}
        onClick={() => desktop ? setCollapsed(!collapsed) : setOpen(!open)}>
        <List size={20} aria-hidden />{desktop && 'Разделы'}
      </button>
      {section !== 'broadcasts' && live > 0
        ? <Link prefetch={false} replace href={sectionHref(event.id, 'broadcasts')} className="catalog-action"
            aria-label="К эфиру" onClick={returnFromReplay}>К эфиру</Link>
        : fallbackBack}
      <h1 title={event.title}>{event.title}</h1>
      {status ?? (section === 'broadcasts' && event.isLive && live > 0 &&
        <span className={styles.live}>В эфире</span>)}
    </header>,
    sidebar: desktop && items && <aside id={id} className={styles.sidebar} data-tournament-sidebar=""
      aria-hidden={collapsed || undefined} ref={node => { if (node) node.inert = collapsed; }}>{items}</aside>,
    drawer: visible && open && !desktop && (
      <dialog id={id} className={styles.drawer} ref={drawer} aria-label="Разделы турнира"
        onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div>
          <div className={styles.title}>
            <strong>{event.title}</strong>
            <button type="button" aria-label="Закрыть разделы" onClick={close}><X size={20} /></button>
          </div>
          {items}
        </div>
      </dialog>
    ),
  };
}
