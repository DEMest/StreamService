'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';
import type { TournamentMultiview } from '@/components/TournamentMultiview';

const message = 'viewer-stage-message fixed inset-x-4 top-1/2 -translate-y-1/2 text-center text-zinc-200';

function LoadingPlayer() {
  const path = usePathname();
  return path?.endsWith('/multiview') ? <p className={message} role="status">Загружаем ковры…</p> : null;
}

const UnavailablePlayer: typeof TournamentMultiview = ({ eventId, mini }) => mini ? null : (
  <div className={message}>
    <p role="alert">Не удалось загрузить ковры</p>
    <button className="mt-4 min-h-11 rounded-xl bg-[#f7d155] px-4 font-semibold text-black"
      onClick={() => window.location.reload()}>Обновить страницу</button>
    <a className="mx-auto block w-fit py-3 underline" href={`/events/${encodeURIComponent(eventId)}?feed=1`}>К схваткам</a>
  </div>
);

// На телефоне плеер живёт над границей ошибок маршрута, чтобы переживать переходы.
// Повторяем только загрузку его модуля, сохраняя страницу и нижние вкладки.
const Player = dynamic(async () => {
  const load = () => import('@/components/TournamentMultiview').then(m => m.TournamentMultiview);
  try {
    return await load();
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'ChunkLoadError') throw error;
    await new Promise(resolve => setTimeout(resolve, 1_000));
    return load().catch(() => UnavailablePlayer);
  }
}, { loading: LoadingPlayer });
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
