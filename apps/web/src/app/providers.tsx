'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { SESSION_CHANGE_KEY } from '@/lib/api';
import { sectionFor } from '@/lib/sections';

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient());
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const changed = (event: StorageEvent) => {
      if (event.key !== SESSION_CHANGE_KEY) return;
      const path = window.location.pathname;
      if (sectionFor(path) || path === '/profile') {
        // Сбросить и локальное состояние форм, которое живёт вне кэша запросов.
        window.location.reload();
      } else {
        client.removeQueries({ type: 'inactive' });
        void client.resetQueries({ queryKey: ['me'] });
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
