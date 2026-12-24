'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { markSessionChanged, SESSION_CHANGE_KEY, SESSION_REFRESH_EVENT } from '@/lib/api';
import { useMobileViewport } from '@/hooks/useMobileViewport';
import { sectionFor } from '@/lib/sections';
import { DockMotionProvider } from '@/components/afisha/useDockMotion';

export function Providers({ children }: { children: React.ReactNode }) {
  useMobileViewport();
  const [client] = useState(() => new QueryClient());
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refreshPersonalized = () => {
      // С истёкшим access cookie эти запросы успевают получить гостевой ответ 200 до refresh.
      // Отменяем и незавершённое чтение, чтобы оно не затёрло отметки текущего аккаунта.
      for (const key of ['public-event', 'public-event-feed', 'public-bouts', 'public-bout-comments', 'public-live-streams']) {
        const queryKey = [key];
        void client.cancelQueries({ queryKey }).then(() => client.invalidateQueries({ queryKey }));
      }
    };
    const changed = (event: StorageEvent) => {
      if (event.key !== SESSION_CHANGE_KEY) return;
      markSessionChanged();
      const path = window.location.pathname;
      if (sectionFor(path) || path === '/profile') {
        // Сбросить и локальное состояние форм, которое живёт вне кэша запросов.
        window.location.reload();
      } else {
        client.removeQueries({ type: 'inactive' });
        void client.resetQueries({ queryKey: ['me'] });
        refreshPersonalized();
      }
    };
    window.addEventListener('storage', changed);
    window.addEventListener(SESSION_REFRESH_EVENT, refreshPersonalized);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener(SESSION_REFRESH_EVENT, refreshPersonalized);
    };
  }, [client]);
  return (
    <QueryClientProvider client={client}>
      <DockMotionProvider>{children}</DockMotionProvider>
    </QueryClientProvider>
  );
}
