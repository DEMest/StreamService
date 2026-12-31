'use client';

import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';

// Next восстанавливает прокрутку окна. У этих двух списков свой скроллер,
// а содержимое возвращается из React Query уже после смены маршрута.
type List = '/events' | '/athletes';
type Position = { top: number; query: string; detail: string };
const saved = new Map<List, Position>();

export function useCatalogReturn(list: List, ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    const scroll = ref.current?.closest('.catalog-scroll');
    if (!scroll || window.location.pathname !== list || !ready || restored.current) return;
    const position = saved.get(list);
    scroll.scrollTop = position?.query === window.location.search ? position.top : 0;
    restored.current = true;
  }, [ready, list]);
  function remember(event: MouseEvent) {
    const link = (event.target as Element).closest('a');
    const scroll = ref.current?.closest('.catalog-scroll');
    if (!link || !scroll || window.location.pathname !== list || !link.pathname.startsWith(list + '/') ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    saved.set(list, { top: scroll.scrollTop, query: window.location.search, detail: link.pathname });
  }
  return { ref, onClickCapture: remember };
}

export function CatalogBack({ list }: { list: List }) {
  const [query, setQuery] = useState('');
  useLayoutEffect(() => {
    const previous = saved.get(list);
    if (previous && previous.detail === window.location.pathname) setQuery(previous.query);
  }, [list]);
  // Иначе Next прокрутит корень списка поверх только что восстановленной позиции.
  return <Link prefetch={false} scroll={false} className={list === '/events' ? 'catalog-action' : 'catalog-link'} href={list + query}>
    {list === '/events' ? 'Турниры' : <><ArrowLeft aria-hidden />Спортсмены</>}
  </Link>;
}
