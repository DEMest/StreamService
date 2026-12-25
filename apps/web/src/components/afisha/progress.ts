'use client';

import { useEffect, useSyncExternalStore, type RefObject } from 'react';
import type { MatPlayerHandle } from '../MatPlayer';
import type { Card } from './cards';

const key = (id: string) => 'liga-position-v1-r-' + id;
const subscribe = (update: () => void) => {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {};
  window.addEventListener('storage', update);
  window.addEventListener('pageshow', update);
  return () => {
    window.removeEventListener('storage', update);
    window.removeEventListener('pageshow', update);
  };
};

export function position(value: string | null, duration: number) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n < duration - 3 ? n : 0;
}
function savedPosition(card: Card | null) {
  if (card?.kind !== 'record') return 0;
  try {
    return position(localStorage.getItem(key(card.id)), card.seconds ?? 0);
  } catch {
    return 0;
  }
}
export function usePlaybackLink(card: Card | null) {
  const progress = useSyncExternalStore(
    subscribe,
    () => savedPosition(card),
    () => 0
  );
  const start = progress || (card?.kind === 'record' ? position(String(card.start), card.seconds ?? 0) : 0);
  const href = card?.kind === 'event' && card.broadcasting && card.video ? card.video : card?.href ?? '';
  return { href: start ? href + '&t=' + start : href, progress, start };
}

// Загружаем метку только при явном переходе с временем. Обычная ссылка
// на архив, в том числе приватная, открывается как и прежде с начала.
export function useArchivePosition(
  player: RefObject<MatPlayerHandle>,
  url: string | null,
  offset: number,
  id?: string,
  retry = false
) {
  useEffect(() => {
    if (!url) return;
    const video = player.current?.getVideoElement();
    if (!video) return;
    const seek = () => {
      // При обрыве в самом конце продолжаем с кадра остановки.
      if (offset > 0 && offset < video.duration - (retry ? 0 : 3)) player.current?.seekTo(offset);
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata', seek, { once: true });
    let last = offset;
    let played = !video.paused;
    function started() {
      played = true;
    }
    const save = () => {
      if (!id || !played || video.seeking || video.readyState < 1 || !Number.isFinite(video.duration)) return;
      const at = Math.floor(video.currentTime);
      last = at;
      try {
        if (at >= video.duration - 3 || at <= 4) localStorage.removeItem(key(id));
        else localStorage.setItem(key(id), String(at));
      } catch {}
    };
    const update = () => {
      if (Math.abs(video.currentTime - last) > 4) save();
    };
    if (id) {
      video.addEventListener('playing', started);
      video.addEventListener('ended', save);
      video.addEventListener('timeupdate', update);
      video.addEventListener('pause', save);
      window.addEventListener('pagehide', save);
    }
    return () => {
      video.removeEventListener('loadedmetadata', seek);
      if (id) {
        save();
        video.removeEventListener('playing', started);
        video.removeEventListener('ended', save);
        video.removeEventListener('timeupdate', update);
        video.removeEventListener('pause', save);
        window.removeEventListener('pagehide', save);
      }
    };
  }, [player, url, offset, id, retry]);
}
