'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMeQuery } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from './Icon';

// Гостевые закладки, записи и отдельные каналы принадлежат браузеру. В хранилище нет названий,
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
type Favorites = ApiSchemas['EventFavoritesDto'];
type Sync = {
  enable: (enabled: boolean) => void;
  account?: string;
  ids: string[];
  busy: boolean;
  toggle: (id: string, saved: boolean) => Promise<string>;
};
const SyncContext = createContext<Sync | null>(null);

export function SavedProvider({ children }: { children: ReactNode }) {
  const [enabled, enable] = useState(false);
  const [writing, setWriting] = useState(false);
  const me = useMeQuery(enabled);
  const account = me.data?.account;
  const viewer = account && !account.needsConsent && !me.isError ? account.id : undefined;
  const client = useQueryClient();
  const queryKey = ['event-favorites', viewer];
  const query = useQuery({
    queryKey,
    enabled: !!viewer,
    queryFn: ({ signal }) => api.get<Favorites>('/v1/me/event-favorites', { signal }),
    refetchInterval: 30000,
    retry: false,
  });
  const ids = useMemo(() => query.data?.viewer === viewer && query.data
    ? query.data.items.map(row => 'e-' + row.id) : empty, [query.data, viewer]);
  async function toggle(id: string, saved: boolean) {
    const eventId = id.slice(2);
    setWriting(true);
    try {
      await client.cancelQueries({ queryKey });
      const result = await api.put<Favorites>('/v1/me/event-favorites', {
        viewer, add: saved ? [] : [eventId], remove: saved ? [eventId] : [],
      });
      if (result.viewer !== viewer) throw new Error();
      client.setQueryData(queryKey, result);
      return saved ? 'Убрано из избранного' : 'В избранном';
    } catch {
      void client.invalidateQueries({ queryKey });
      return 'Не удалось сохранить закладку. Повторите попытку.';
    } finally {
      setWriting(false);
    }
  }
  return <SyncContext.Provider value={{ enable, account: viewer, ids,
    busy: writing || (enabled && me.isLoading) || (!!viewer && query.isLoading), toggle }}>
    {children}
  </SyncContext.Provider>;
}

export function useSaved() {
  const items = useSyncExternalStore(subscribe, read, () => empty);
  const sync = useContext(SyncContext);
  const enable = sync?.enable;
  useEffect(() => { enable?.(true); }, [enable]);
  // Гостевые турниры не переносим в чужой профиль на общем компьютере.
  return useMemo(() => new Set(sync?.account
    ? [...items.filter(id => !id.startsWith('e-')), ...sync.ids]
    : items), [items, sync?.account, sync?.ids]);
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
  const sync = useContext(SyncContext);
  const tournament = id.startsWith('e-');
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
        disabled={tournament && sync?.busy}
        onClick={() => {
          if (tournament && sync?.account) void sync.toggle(id, saved).then(setMessage);
          else setMessage(toggleSaved(id));
        }}
      >
        <Icon name="bookmark" size={19} />
      </button>
      <span role="status" className="sr-only">
        {message}
      </span>
    </>
  );
}
