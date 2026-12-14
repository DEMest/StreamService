'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';

const Player = dynamic(() => import('@/components/TournamentMultiview').then(m => m.TournamentMultiview));
const StartViewing = createContext<((eventId: string) => void) | null>(null);

export function MultiviewRoute({ eventId, phone }: { eventId: string; phone: boolean }) {
  const start = useContext(StartViewing);
  useEffect(() => {
    if (phone) start?.(eventId);
  }, [phone, start, eventId]);

  if (!phone) return <Player key={eventId} eventId={eventId} />;
  return <div data-multiview="" className="flex-1" />;
}

// «Назад» с афиши может вести как на /events, так и на /. Эти страницы
// разделяют только корневой layout. Плеер должен оставаться в том же дереве.
export function MultiviewStage({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [eventId, setEventId] = useState<string>();
  const eventPath = eventId && `/events/${encodeURIComponent(eventId)}`;
  const full = path === `${eventPath}/multiview`;
  const posters = path === '/' || path === '/events';
  const keep = eventPath && (full || posters || path === eventPath || path?.startsWith(`${eventPath}/athletes/`));
  useEffect(() => {
    if (eventId && !keep && !path?.endsWith('/multiview')) setEventId(undefined);
  }, [eventId, keep, path]);

  return (
    <StartViewing.Provider value={setEventId}>
      {children}
      {eventId && keep && <Player key={eventId} eventId={eventId} phone
        mini={full ? undefined : posters ? 'posters' : 'bouts'} onClose={() => setEventId(undefined)} />}
    </StartViewing.Provider>
  );
}
