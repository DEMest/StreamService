'use client';

import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { venueViewMode } from '@/lib/bout-media';
import type { MatPlayerHandle } from './MatPlayer';
import { TimingOverlay } from './TimingOverlay';
import type { PlayerViewMode } from './ViewSwitcher';

export type WatchVenue = { eventId: string; venueId: string; quad: number | null };
type Player = RefObject<MatPlayerHandle>;

export function TimingRegion({ quad, children }: { quad?: number | null; children: ReactNode }) {
  return <div className="absolute inset-0" data-quad={quad} style={quad ? {
    width: '50%', height: '50%', left: quad % 2 === 0 ? '50%' : 0, top: quad > 2 ? '50%' : 0,
  } : undefined}>{children}</div>;
}

export function TimingFrame({ player, split, inset, children }: {
  player: Player; split: boolean; inset?: boolean; children: ReactNode;
}) {
  const [aspect, setAspect] = useState(16 / 9);
  useEffect(() => {
    const video = player.current?.getVideoElement();
    if (!video || !split) return;
    function measure() {
      if (video?.videoWidth && video.videoHeight) setAspect(video.videoWidth / video.videoHeight);
    }
    measure();
    video.addEventListener('resize', measure);
    return () => video.removeEventListener('resize', measure);
  }, [player, split]);
  return <div
    className="watch-timing pointer-events-none absolute inset-0 grid place-items-center [container-type:size]">
    <div className="relative h-full w-full" style={split
      ? { width: `min(100%, ${aspect * 100}cqh)`, height: `min(100%, ${100 / aspect}cqw)` }
      : { height: inset ? 'calc(100% - 7rem)' : '100%' }}>
      {children}
    </div>
  </div>;
}

function EventTiming({ venues, player, split }: { venues: WatchVenue[]; player: Player; split: boolean }) {
  const { timelines } = usePublicScoreboard(venues[0].eventId);
  return <>{venues.map(({ venueId, quad }) => {
    const timeline = timelines.get(venueId);
    if (!timeline) return null;
    return <TimingRegion key={venueId} quad={split ? quad : undefined}>
      <TimingOverlay timeline={timeline} player={player} />
    </TimingRegion>;
  })}</>;
}

export function WatchTiming({ venues, player, composite, viewMode, inset }: {
  venues: WatchVenue[]; player: Player; composite: boolean; viewMode: PlayerViewMode; inset: boolean;
}) {
  const split = composite && viewMode === 'multicam';
  const events = new Map<string, WatchVenue[]>();
  for (const venue of venues) {
    // При ошибочной двойной привязке одной камеры не назначаем ей произвольный счёт.
    if (venues.some(other => other !== venue && (!composite || other.quad === venue.quad))) continue;
    if (composite && (split ? !venue.quad : venueViewMode(venue.quad) !== viewMode)) continue;
    const group = events.get(venue.eventId) ?? [];
    group.push(venue);
    events.set(venue.eventId, group);
  }

  return <TimingFrame player={player} split={split} inset={inset}>
    {Array.from(events, ([id, group]) => <EventTiming key={id} venues={group} player={player} split={split} />)}
  </TimingFrame>;
}
