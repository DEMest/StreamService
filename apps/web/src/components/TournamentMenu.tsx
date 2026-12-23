'use client';

import { useEffect, useId, useRef, useState, type Touch, type TouchEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CaretDown, List, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath } from '@/lib/catalog';
import { labels, sectionHref, sections, type Section } from '@/lib/tournament-sections';
import styles from './TournamentMenu.module.css';

type Detail = ApiSchemas['EventDetailDto'];

function MenuItems({ event, close }: { event: Detail; close: () => void }) {
  // Данные о составе и результатах не должны задерживать первый кадр.
  const detail = useQuery({
    queryKey: ['public-event', event.id, 'world'],
    queryFn: ({ signal }) => api.get<Detail>(`/v1/public${eventPath(event.id)}?catalog=world`, { signal }),
    staleTime: 10_000, retry: retryRateLimitedRead,
  });
  const info = detail.data?.catalog ?? event.catalog;
  const tabs: Section[] = info ? sections(info) : ['overview', 'broadcasts'];
  return <nav className={styles.items} aria-label="Разделы турнира">
    {tabs.map(key => key === 'broadcasts'
      ? <button type="button" key={key} aria-current="page" onClick={close}>
          {labels[key]}<span>{event.venues.filter(v => v.hlsUrl).length}</span>
        </button>
      : <Link key={key} prefetch={false} replace href={sectionHref(event.id, key)} onClick={close}>
          {labels[key]}{key === 'recordings' && <span>{info?.recordingCount}</span>}
        </Link>)}
    {!info && (detail.isError
      ? <button type="button" onClick={() => void detail.refetch()}>Загрузить разделы повторно</button>
      : <span role="status">Загружаем разделы…</span>)}
  </nav>;
}

export function useTournamentMenu(event: Detail, enabled: boolean, desktop: boolean) {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const start = useRef<Touch>();
  const id = useId();
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!enabled) setOpen(false);
    if (!enabled || !open) return;
    if (!desktop) {
      const dialog = drawer.current;
      dialog?.showModal();
      return () => dialog?.close();
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const outside = (e: Event) => { if (!bar.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [enabled, open, desktop]);

  // Жест начинается на шапке или у левого края видео. У шкалы, карточек и чата свои жесты.
  const gestures = !enabled || desktop ? undefined : {
    onTouchStart(e: TouchEvent) {
      const point = e.touches[0];
      const target = e.target as Element;
      start.current = e.touches.length === 1 && (open || bar.current?.contains(target) ||
        (point.clientX <= 96 && target.closest('[data-menu-swipe]') && !target.closest('.player-controls')))
        ? point : undefined;
    },
    onTouchCancel() { start.current = undefined; },
    onTouchEnd(e: TouchEvent) {
      const from = start.current;
      start.current = undefined;
      if (!from || e.touches.length || e.changedTouches.length !== 1) return;
      const to = e.changedTouches[0];
      const dx = (to.clientX - from.clientX) * (open ? -1 : 1);
      if (dx < 55 || dx < Math.abs(to.clientY - from.clientY) * 1.5) return;
      if (open) close();
      else setOpen(true);
    },
  };
  const items = open && <MenuItems event={event} close={close} />;
  return {
    gestures,
    toolbar: enabled && <header ref={bar} className={styles.bar}>
      <button type="button" ref={trigger} className={styles.trigger} aria-label="Разделы турнира"
        aria-controls={open ? id : undefined} aria-expanded={open} aria-haspopup={desktop ? undefined : 'dialog'}
        onClick={() => setOpen(!open)}>
        <List size={20} aria-hidden />
        {desktop && <>Разделы<CaretDown size={14} aria-hidden /></>}
      </button>
      <h1>{event.title}</h1>
      {event.isLive && event.venues.some(venue => venue.hlsUrl) && <span className={styles.live}>В эфире</span>}
      {open && desktop && <div id={id} className={styles.panel}>{items}</div>}
    </header>,
    drawer: enabled && open && !desktop && (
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
