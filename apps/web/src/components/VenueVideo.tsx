'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';
import type { PlayerViewMode } from './ViewSwitcher';

const FRAME_TIMEOUT_MS = 6_000;
const STARTUP_TIMEOUT_MS = 12_000;
const VIDEO_RETRY_MS = 3_000;

export function VenueVideo({
  src, viewMode, active, fallback, pending, playerRef, volume, onMutedFallback, renderFrame,
}: {
  src: string;
  viewMode: PlayerViewMode;
  active: boolean;
  fallback: ReactNode;
  pending?: ReactNode;
  playerRef?: Ref<MatPlayerHandle>;
  volume: number;
  onMutedFallback?: () => void;
  renderFrame?: (media: ReactNode, showVideo: boolean) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const progress = useRef({ at: 0, time: -1 });

  useEffect(() => {
    if (!active) return;
    if (state === 'unavailable') {
      const retry = window.setTimeout(() => {
        setAttempt((previous) => previous + 1);
        setState('loading');
      }, VIDEO_RETRY_MS);
      return () => window.clearTimeout(retry);
    }

    progress.current = { at: performance.now(), time: -1 };
    const timeout = state === 'ready' ? FRAME_TIMEOUT_MS : STARTUP_TIMEOUT_MS;
    const watchdog = window.setInterval(() => {
      if (performance.now() - progress.current.at >= timeout) setState('unavailable');
    }, 1_000);
    return () => window.clearInterval(watchdog);
  }, [active, state]);

  const showingPoster = state === 'loading' && attempt === 0 && pending != null;
  const media = (
    <div className="relative h-full w-full">
      {state !== 'ready' && (showingPoster ? pending : fallback)}
      {state !== 'unavailable' && (
        <div
          aria-hidden={state !== 'ready'}
          className={`absolute inset-0 ${state === 'ready' ? '' : 'pointer-events-none opacity-0'}`}
        >
          <MatPlayer
            ref={playerRef}
            viewMode={viewMode}
            streamUrl={src}
            paused={!active}
            volume={active ? volume : 0}
            onMutedFallback={onMutedFallback}
            onFirstFrame={() => setState('ready')}
            onPlaybackError={() => setState('unavailable')}
            onTimeUpdate={(time) => {
              if (time !== progress.current.time) progress.current = { at: performance.now(), time };
            }}
          />
        </div>
      )}
    </div>
  );
  return renderFrame ? renderFrame(media, state === 'ready' || showingPoster) : media;
}
