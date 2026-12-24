'use client';

import { useEffect, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { boutMedia } from '@/lib/bout-media';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import type { ApiSchemas } from '@/lib/api';
import type { MatPlayerHandle } from './MatPlayer';
import { AthleteFace } from './AthleteFace';
import { BoutResult, boutScoreText } from './BoutResult';
import { VenueVideo } from './VenueVideo';
import { OfficialsClock } from './TimingOverlay';
import { latestTiming, type Timeline } from '@/lib/timing';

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

function AthleteBackdrop({ athlete, red, showPhoto }: { athlete: Athlete; red: boolean; showPhoto: boolean }) {
  const initials = athlete ? `${athlete.lastName[0] ?? ''}${athlete.firstName[0] ?? ''}`.toUpperCase() : '—';
  return (
    <div className={`relative grid place-items-center overflow-hidden ${red ? 'bg-rose-950' : 'bg-sky-950'}`}>
      <span className="text-[clamp(5rem,24vw,17rem)] font-black text-white/20">{initials}</span>
      {showPhoto && athlete?.photoUrl && (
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

function BoutScoreboard({ eventId, bout, playback, timeline }: Pick<BoutCardMediaProps, 'eventId' | 'bout' | 'playback' | 'timeline'>) {
  // Все табло остаются в DOM для прокрутки, но фотографии нужны лишь в окне предзагрузки видео.
  const showPhoto = playback !== 'idle';
  const walkover = bout.victoryMethod === 'walkover';
  const points = 'break-all text-5xl font-bold leading-none tabular-nums sm:text-7xl landscape:max-lg:text-4xl';
  return (
    <div className="relative isolate flex h-full min-h-64 w-full flex-col justify-center overflow-hidden bg-zinc-950 text-white landscape:max-lg:min-h-0">
      <div aria-hidden="true" className="absolute inset-0 -z-10 grid grid-cols-2 opacity-70">
        <AthleteBackdrop athlete={bout.redAthlete} showPhoto={showPhoto} red />
        <AthleteBackdrop athlete={bout.blueAthlete} showPhoto={showPhoto} red={false} />
        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/55 to-black/35" />
      </div>
      <div className="space-y-4 p-4 text-center sm:p-8 landscape:max-lg:space-y-1 landscape:max-lg:p-2">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Табло</h2>
          <p className="text-xs text-zinc-200">
            Ковёр {bout.venueNumber} <span aria-hidden="true">·</span> {BOUT_STATUS_LABELS[bout.status]}
          </p>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2">
          <AthleteFace eventId={eventId} athlete={bout.redAthlete} label={bout.redLabel} showPhoto={showPhoto} red />
          <span className="row-span-2 text-2xl text-zinc-200" aria-hidden="true">{walkover ? '—' : ':'}</span>
          <AthleteFace eventId={eventId} athlete={bout.blueAthlete} label={bout.blueLabel} showPhoto={showPhoto} />
          {!walkover && <>
            <span className={points}>{bout.redScore}</span>
            <span className={points}>{bout.blueScore}</span>
          </>}
        </div>
        <div className="text-xl font-semibold tabular-nums">
          {walkover ? <span className="text-2xl">{boutScoreText(bout)}</span>
            : bout.status === 'live' && latestTiming(timeline, bout.id)
              ? <OfficialsClock timeline={timeline} boutId={bout.id} />
              : <BoutElapsedTime {...bout} active={playback === 'active'} />}
          <BoutResult bout={bout} className="mt-1" />
        </div>
        {!walkover && !!bout.recentActions?.length && (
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
  eventId: string;
  bout: BoutCard;
  cover?: boolean;
  standaloneRecording?: boolean;
  onReady?: () => void;
  onStall?: () => void;
  timeline?: Timeline;
  playback?: 'active' | 'preload' | 'idle';
  volume?: number;
  playerRef?: Ref<MatPlayerHandle>;
  controls?: ComponentProps<typeof VenueVideo>['playback'];
  pending?: ReactNode;
  onMutedFallback?: () => void;
  renderFrame?: RenderFrame;
};

export function BoutCardMedia({
  eventId, bout, playback = 'active', volume = 0, playerRef, pending, onMutedFallback, renderFrame, cover, onReady,
  onStall, timeline, controls, standaloneRecording,
}: BoutCardMediaProps) {
  const { hlsUrl, viewMode } = boutMedia(bout);
  const active = playback === 'active';
  const fallback = standaloneRecording ? null :
    <BoutScoreboard eventId={eventId} bout={bout} playback={playback} timeline={timeline} />;
  if (!hlsUrl || playback === 'idle') return renderFrame ? renderFrame(fallback, false) : fallback;
  return (
    <VenueVideo
      key={`${bout.id}|${hlsUrl}|${viewMode}`}
      src={hlsUrl}
      cover={cover}
      onReady={onReady}
      onStall={onStall}
      isArchive={bout.status === 'finished'}
      viewMode={viewMode}
      active={active}
      fallback={fallback}
      pending={pending}
      playerRef={playerRef}
      playback={controls}
      volume={volume}
      onMutedFallback={onMutedFallback}
      renderFrame={renderFrame}
    />
  );
}
