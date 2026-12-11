'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { boutMedia } from '@/lib/bout-media';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import type { ApiSchemas } from '@/lib/api';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';
import type { PlayerViewMode } from './ViewSwitcher';

type BoutCard = ApiSchemas['BoutCardDto'];
type Athlete = BoutCard['redAthlete'];
type BoutAction = ApiSchemas['BoutRecentActionDto'];

const ACTION_LABELS: Record<BoutAction['kind'], string> = {
  start: 'Начало схватки',
  score: 'Изменение счёта',
  finish: 'Итог',
  undo: 'Отмена действия',
};

export function BoutElapsedTime({
  startedAt, endedAt, status, active = true, className,
}: Pick<BoutCard, 'startedAt' | 'endedAt' | 'status'> & { active?: boolean; className?: string }) {
  const [now, setNow] = useState<number>();
  const start = startedAt ? Date.parse(startedAt) : NaN;
  useEffect(() => {
    if (status !== 'live' || !Number.isFinite(start)) return;
    setNow(Date.now());
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active, start, status]);

  const end = endedAt ? Date.parse(endedAt) : status === 'live' ? now : undefined;
  const seconds = end === undefined ? NaN : Math.max(0, Math.floor((end - start) / 1_000));
  const formatted = Number.isFinite(seconds)
    ? `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    : '—';
  return <time className={className} aria-label={`Время с начала схватки: ${formatted}`}>{formatted}</time>;
}

function AthleteBackdrop({ athlete, red }: { athlete: Athlete; red: boolean }) {
  const initials = athlete ? `${athlete.lastName[0] ?? ''}${athlete.firstName[0] ?? ''}`.toUpperCase() : '—';
  return (
    <div className={`relative grid place-items-center overflow-hidden ${red ? 'bg-rose-950' : 'bg-sky-950'}`}>
      <span className="text-[clamp(5rem,24vw,17rem)] font-black text-white/20">{initials}</span>
      {athlete?.photoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={athlete.photoUrl}
          key={athlete.photoUrl}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-top opacity-40"
          onError={(event) => { event.currentTarget.style.display = 'none'; }}
        />
      )}
    </div>
  );
}

function BoutScoreboard({ bout, active }: { bout: BoutCard; active: boolean }) {
  return (
    <div className="relative isolate flex h-full min-h-64 w-full flex-col justify-center overflow-hidden bg-zinc-950 text-white">
      <div aria-hidden="true" className="absolute inset-0 -z-10 grid grid-cols-2 opacity-70">
        <AthleteBackdrop athlete={bout.redAthlete} red />
        <AthleteBackdrop athlete={bout.blueAthlete} red={false} />
        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/55 to-black/35" />
      </div>
      <div className="space-y-4 p-4 text-center sm:p-8">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Табло</h2>
          <p className="text-xs text-zinc-200">
            Ковёр {bout.venueNumber} <span aria-hidden="true">·</span> {BOUT_STATUS_LABELS[bout.status]}
          </p>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2">
          <span className="break-words font-semibold text-rose-100 sm:text-lg">
            {bout.redAthlete?.lastName ?? 'Красный'}
          </span>
          <span className="row-span-2 text-2xl text-zinc-200" aria-hidden="true">:</span>
          <span className="break-words font-semibold text-sky-100 sm:text-lg">
            {bout.blueAthlete?.lastName ?? 'Синий'}
          </span>
          <span className="break-all text-5xl font-bold leading-none tabular-nums sm:text-7xl">{bout.redScore}</span>
          <span className="break-all text-5xl font-bold leading-none tabular-nums sm:text-7xl">{bout.blueScore}</span>
        </div>
        <div className="text-xl font-semibold tabular-nums">
          <BoutElapsedTime {...bout} active={active} />
        </div>
        {!!bout.recentActions?.length && (
          <ul aria-label="Последние действия" className="space-y-1 text-xs tabular-nums text-zinc-200 sm:text-sm">
            {bout.recentActions.map(({ revision, kind, redScore, blueScore }) => (
              <li key={revision}>
                {ACTION_LABELS[kind]}
                {kind !== 'start' && <span className="ml-2 whitespace-nowrap">{redScore} : {blueScore}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

type RenderFrame = (media: ReactNode, showVideo: boolean) => ReactNode;

type BoutCardMediaProps = {
  bout: BoutCard;
  playback?: 'active' | 'preload' | 'idle';
  volume?: number;
  playerRef?: Ref<MatPlayerHandle>;
  pending?: ReactNode;
  onMutedFallback?: () => void;
  renderFrame?: RenderFrame;
};

const FRAME_TIMEOUT_MS = 6_000;
const STARTUP_TIMEOUT_MS = 12_000;
const VIDEO_RETRY_MS = 3_000;

function BoutVideo({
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
  renderFrame?: RenderFrame;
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

export function BoutCardMedia({
  bout, playback = 'active', volume = 0, playerRef, pending, onMutedFallback, renderFrame,
}: BoutCardMediaProps) {
  const { hlsUrl, viewMode } = boutMedia(bout);
  const active = playback === 'active';
  const fallback = <BoutScoreboard bout={bout} active={active} />;
  if (!hlsUrl || playback === 'idle') return renderFrame ? renderFrame(fallback, false) : fallback;
  return (
    <BoutVideo
      key={`${bout.id}|${hlsUrl}|${viewMode}`}
      src={hlsUrl}
      viewMode={viewMode}
      active={active}
      fallback={fallback}
      pending={pending}
      playerRef={playerRef}
      volume={volume}
      onMutedFallback={onMutedFallback}
      renderFrame={renderFrame}
    />
  );
}
