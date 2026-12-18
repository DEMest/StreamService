'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { CatalogKind, catalogParams, catalogPath } from '@/lib/catalog';

const desktop = '(min-width: 1024px)';
function subscribe(listener: () => void) {
  const media = window.matchMedia(desktop);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function useCatalogDesktop(phone: boolean) {
  const wide = useSyncExternalStore(subscribe, () => window.matchMedia(desktop).matches, () => true);
  return !phone && wide;
}

export function useCatalog(kind: CatalogKind) {
  const url = useSearchParams();
  const pathname = usePathname();
  const params = catalogParams(url, kind);
  const applied = params.get('q') ?? '';
  const [query, setQuery] = useState(applied);
  const [expanded, setExpanded] = useState(false);
  const replace = useCallback((next: URLSearchParams) => {
    const href = catalogPath(pathname, next);
    window.history.replaceState(null, '', href);
  }, [pathname]);
  useEffect(() => { setQuery(applied); }, [applied]);
  useEffect(() => {
    if (applied === query.trim()) return;
    const timeout = window.setTimeout(() => {
      const next = catalogParams(new URLSearchParams(window.location.search), kind);
      if (query.trim()) next.set('q', query.trim());
      else next.delete('q');
      replace(next);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [applied, query, replace, kind]);

  function apply(next: URLSearchParams) {
    if (query.trim()) next.set('q', query.trim());
    setExpanded(false);
    replace(next);
  }
  function reset() {
    setQuery('');
    replace(new URLSearchParams());
    setExpanded(false);
  }
  return { kind, params, query, setQuery, apply, reset, expanded, setExpanded };
}

export type CatalogControls = ReturnType<typeof useCatalog>;
