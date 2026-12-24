'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useQoeBeacon } from '@/hooks/useQoeBeacon';
import { liveChat } from '@/lib/bout-media';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';
import type { PlayerViewMode } from './ViewSwitcher';

const FRAME_TIMEOUT_MS = 6_000;
const STARTUP_TIMEOUT_MS = 12_000;
const VIDEO_RETRY_MS = 3_000;

export function VenueVideo({
  src, viewMode, active, fallback, pending, playerRef, volume, onMutedFallback, renderFrame, isArchive = false,
  cover, onReady, onStall, playback,
}: {
  src: string;
  isArchive?: boolean;
  cover?: boolean;
  onReady?: () => void;
  onStall?: () => void;
  playback?: {
    paused: boolean;
    maxAutoHeight?: number;
    gridTile?: boolean;
    onTimeUpdate: (position: number, end: number, live: boolean, start: number) => void;
    onQualityChange?: (index: number) => void;
  };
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
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable' | 'ended'>('loading');
  const progress = useRef({ at: 0, time: -1 });
  const channel = playback && liveChat(src);
  const qoe = useQoeBeacon({
    orgSlug: channel?.orgSlug ?? '', streamSlug: channel?.streamSlug ?? '', enabled: !!channel && active,
  });

  useEffect(() => {
    if (active && state === 'ready') onReady?.();
  }, [active, state, onReady]);

  useEffect(() => {
    if (!active || playback?.paused || state === 'ended') return;
    if (state === 'unavailable') {
      if (isArchive) return;
      const retry = window.setTimeout(() => {
        setAttempt((previous) => previous + 1);
        setState('loading');
      }, VIDEO_RETRY_MS);
      return () => window.clearTimeout(retry);
    }

    progress.current = { at: performance.now(), time: -1 };
    const timeout = state === 'ready' ? FRAME_TIMEOUT_MS : STARTUP_TIMEOUT_MS;
    const watchdog = window.setInterval(() => {
      if (performance.now() - progress.current.at >= timeout) {
        onStall?.();
        setState('unavailable');
      }
    }, 1_000);
    return () => window.clearInterval(watchdog);
  }, [active, state, isArchive, onStall, playback?.paused]);

  const showingPoster = state === 'loading' && attempt === 0 && pending != null;
  const media = (
    <div className="relative h-full w-full">
      {state !== 'ready' && (showingPoster ? pending : fallback)}
      {state === 'loading' && !showingPoster && fallback === null && <span role="status">Загружаем запись…</span>}
      {isArchive && active && (state === 'ended' || state === 'unavailable') && (
        <button
          type="button"
          className="mx-auto mt-3 block rounded-lg bg-zinc-800 px-4 py-3 text-sm text-white"
          onClick={() => setState('loading')}
        >
          {state === 'ended' ? 'Смотреть запись ещё раз' : 'Повторить загрузку записи'}
        </button>
      )}
      {(state === 'ready' || state === 'loading') && (
        <div
          aria-hidden={state !== 'ready'}
          className={`absolute inset-0 ${state === 'ready' ? '' : 'pointer-events-none opacity-0'}`}
        >
          <MatPlayer
            ref={playerRef}
            cover={cover}
            viewMode={viewMode}
            streamUrl={src}
            isArchive={isArchive}
            paused={!active || !!playback?.paused}
            dvr={!!playback}
            onStall={channel ? qoe.onStall : undefined}
            onFragLoad={channel ? qoe.onFragLoad : undefined}
            onAlive={channel ? qoe.onAlive : undefined}
            onRendition={channel ? qoe.onQuality : undefined}
            onQualityChange={playback?.onQualityChange}
            maxAutoHeight={playback?.maxAutoHeight}
            gridTile={playback?.gridTile}
            volume={active ? volume : 0}
            onMutedFallback={onMutedFallback}
            onFirstFrame={() => setState('ready')}
            onEnded={isArchive ? () => setState('ended') : undefined}
            onPlaybackError={() => setState('unavailable')}
            onTimeUpdate={(time, end, live, start) => {
              if (time !== progress.current.time) progress.current = { at: performance.now(), time };
              playback?.onTimeUpdate(time, end, live, start);
            }}
          />
        </div>
      )}
    </div>
  );
  return renderFrame ? renderFrame(media, state === 'ready' || showingPoster) : media;
}
