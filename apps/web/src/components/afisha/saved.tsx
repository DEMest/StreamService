'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { Icon } from './Icon';

// Закладки публичных карточек принадлежат браузеру. В хранилище нет названий,
// адресов трансляций, ключей доступа или сведений об аккаунте.
const key = 'liga-afisha-catalog-bookmarks-v1';
const changed = 'liga-bookmarks-changed';
const empty: string[] = [];
let cached: string[] | undefined;
let memoryOnly = false;
function read() {
  if (cached) return cached;
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(list))
      return (cached = list
        .filter(
          (v): v is string => typeof v === 'string' && /^[erl]-.{1,277}$/.test(v) && !/^[erl]-\.{1,2}$/.test(v)
        )
        .slice(-200));
  } catch {}
  return (cached = empty);
}
function subscribe(update: () => void) {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {};
  function sync(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    cached = undefined;
    update();
  }
  window.addEventListener('storage', sync);
  window.addEventListener(changed, update);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(changed, update);
  };
}
export function useSaved() {
  const items = useSyncExternalStore(subscribe, read, () => empty);
  return useMemo(() => new Set(items), [items]);
}
function toggleSaved(id: string) {
  const ids = new Set(read());
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  cached = Array.from(ids).slice(-200);
  try {
    localStorage.setItem(key, JSON.stringify(cached));
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
  window.dispatchEvent(new Event(changed));
  return memoryOnly ? 'Сохранено только в этой вкладке' : ids.has(id) ? 'В избранном' : 'Убрано из избранного';
}
export function Bookmark({ id }: { id: string }) {
  const saved = useSaved().has(id);
  const [message, setMessage] = useState('');
  const label = saved ? 'Убрать из избранного' : 'В избранное';
  return (
    <>
      <button
        type="button"
        className={`circle bookmark${saved ? ' saved' : ''}`}
        title={label}
        aria-label={label}
        aria-pressed={saved}
        onClick={() => setMessage(toggleSaved(id))}
      >
        <Icon name="bookmark" size={19} />
      </button>
      <span role="status" className="sr-only">
        {message}
      </span>
    </>
  );
}
