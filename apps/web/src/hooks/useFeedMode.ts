'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'bout-feed:mode';
type Mode = 'video' | 'score';

// Мобильный мини-плеер живёт в корневом layout и переживает смену страниц.
export const MiniPlayerContext = createContext<((eventId?: string) => void) | null>(null);

export function useFeedMode(incomingQuery: string, openRecording = false) {
  const closeMini = useContext(MiniPlayerContext);
  const [mode, setMode] = useState<Mode>();
  const lastStall = useRef<number>();
  const [suggest, setSuggest] = useState(false);
  const onStall = useCallback(() => {
    const now = Date.now();
    if (lastStall.current && now - lastStall.current < 120_000) setSuggest(true);
    lastStall.current = now;
  }, []);
  const select = useCallback((next: Mode) => {
    setMode(next);
    setSuggest(false);
    if (next === 'video' && window.location) {
      const url = new URL(window.location.href);
      if (url.searchParams.get('feed') === 'score') {
        url.searchParams.set('feed', '1');
        window.history.replaceState(window.history.state, '', url.href);
      }
    }
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // В приватном режиме сохраняем выбор до выхода из ленты.
    }
  }, []);

  useEffect(() => {
    const feed = new URLSearchParams(incomingQuery).get('feed');
    if (feed === 'score') return setMode(feed);
    if (openRecording) return setMode('video');
    try {
      const preference = localStorage.getItem(STORAGE_KEY);
      if (preference === 'video' || preference === 'score') return setMode(preference);
    } catch {
      // Выбор сети работает и без localStorage.
    }
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    const slow = connection?.effectiveType === '2g' || connection?.effectiveType === 'slow-2g';
    setMode(connection?.saveData || slow ? 'score' : 'video');
  }, [incomingQuery, openRecording]);
  useEffect(() => {
    // На странице записи второй плеер перекрывает кадр и продолжает тянуть эфир.
    if (openRecording || mode === 'score') closeMini?.(undefined);
  }, [mode, openRecording, closeMini]);

  return { mode, select, onStall, suggest };
}
