'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowsClockwise, ArrowsOut, CaretLeft, ChatCircle, SpeakerHigh, SpeakerSlash, X,
} from '@phosphor-icons/react';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { boutMedia } from '@/lib/bout-media';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { latestTiming, recordingTimingAt, type Timeline, type Timing } from '@/lib/timing';
import { usePlayback } from './PlayerControls';
import { BoutRecordingView } from './BoutRecordingView';
import { BroadcastBoard, TimingOverlay } from './TimingOverlay';
import { TimingFrame } from './WatchTiming';
import { AthleteFace } from './AthleteFace';
import { BoutCardBack, PartnerLogo } from './BoutCardBack';
import { BoutCardMedia, BoutElapsedTime } from './BoutCardMedia';
import { BoutLike } from './BoutLike';
import { BoutResult, boutLastNames } from './BoutResult';
import { Chat } from './Chat';
import type { MatPlayerHandle } from './MatPlayer';

type Bout = ApiSchemas['BoutCardDto'];

function RecordingOverlay({ eventId, bout, position, bottom }: {
  eventId: string; bout: Bout; position: number; bottom: boolean;
}) {
  const { data } = useQuery({
    queryKey: ['bout-recording-timing', eventId, bout.id, bout.endedAt],
    queryFn: ({ signal }) => api.get<ApiSchemas['BoutRecordingTimingDto']>(
      `/v1/public/events/${encodeURIComponent(eventId)}/bouts/${encodeURIComponent(bout.id)}/recording/${Date.parse(bout.endedAt!)}/timing`,
      { signal },
    ),
    staleTime: 60_000, retry: retryRateLimitedRead,
  });
  if (!data) return null;
  const point = recordingTimingAt(data, bout.id, position);
  if (!point) return null;
  const settings = data.settings;
  return <BroadcastBoard point={point} time={point.at} venueName={settings.name} bottom={bottom}
    design={settings.overlayStyle} logo={settings.logoUrl} background={settings.backgroundUrl} />;
}

function Action({ label, children, onClick, pressed }: {
  label: string;
  children: ReactNode;
  onClick?: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className="bout-action grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-40"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={!onClick}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function VideoScore({ bout, active, venueName }: { bout: Bout; active: boolean; venueName?: string | null }) {
  const { red, blue } = boutLastNames(bout);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap text-xs font-semibold sm:gap-4 sm:text-base">
      <span className={`rounded-lg px-1.5 py-1 text-center text-[10px] leading-tight sm:px-3 sm:text-sm ${
        bout.status === 'live' ? 'bg-red-600' : 'bg-zinc-700'}`}>
        {BOUT_STATUS_LABELS[bout.status]}<span className="hidden sm:inline"> · </span>
        <span className="block max-w-[25vw] truncate sm:inline-block sm:align-bottom">
          {venueName || `Ковёр ${bout.venueNumber}`}
        </span>
      </span>
      <span className="flex-1 truncate text-right text-rose-200">{red || 'Красный'}</span>
      <span className="text-lg font-bold tabular-nums sm:text-3xl" aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
        {bout.redScore} : {bout.blueScore}
      </span>
      <span className="flex-1 truncate text-sky-200">{blue || 'Синий'}</span>
      <BoutElapsedTime {...bout} active={active} className="tabular-nums" />
    </div>
  );
}

export function BoutVideoScore({ eventId, bout, active, timing, venueName }: {
  eventId: string; bout: Bout; active: boolean; timing?: Timing; venueName?: string | null;
}) {
  const venue = venueName || `Ковёр ${bout.venueNumber}`;
  const meta = [venue, timing?.discipline, timing?.stage];
  return (
    <div className="bout-summary border px-3 py-2.5 sm:px-5 sm:py-4
      landscape:max-lg:p-2 lg:col-start-2 lg:row-start-1">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
        <span className="min-w-0 truncate text-zinc-300">
          {meta.filter(Boolean).join(' · ')}
        </span>
        <span className={bout.status === 'live' ? 'font-bold text-emerald-400' : 'text-zinc-400'}>
          {BOUT_STATUS_LABELS[bout.status]}
        </span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <AthleteFace eventId={eventId} athlete={bout.redAthlete} label={bout.redLabel} red />
        {timing ? <div className="text-center tabular-nums">
          <div className="text-xl font-bold">{timing.number != null ? `№${timing.number}` : 'VS'}</div>
          <span className="text-sm text-zinc-400">{timing.weightClass || bout.weightClass}</span>
        </div> : <div className="flex flex-col items-center">
          <span className="whitespace-nowrap text-3xl font-bold tabular-nums sm:text-5xl landscape:max-lg:text-2xl"
            aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
            {bout.redScore} <span className="text-zinc-500">:</span> {bout.blueScore}
          </span>
          <BoutElapsedTime {...bout} active={active} className="text-xs tabular-nums text-zinc-400" />
        </div>}
        <AthleteFace eventId={eventId} athlete={bout.blueAthlete} label={bout.blueLabel} />
      </div>
      {!timing && <BoutResult bout={bout} className="mt-2" />}
    </div>
  );
}

type BoutCardProps = {
  sidebar?: ReactNode;
  wide?: boolean;
  eventId: string;
  partner?: ApiSchemas['EventPartnerDto'] | null;
  bout: Bout;
  active: boolean;
  visible: boolean;
  warm: boolean;
  sound: boolean;
  onSound: (enabled: boolean) => void;
  onAccessChanged: () => void;
  expanded: boolean;
  onReady?: () => void;
  sidePanel: boolean;
  single?: boolean;
  timeline?: Timeline;
  venueName?: string | null;
  onStall?: () => void;
  onPosition?: (at: number) => void;
  expand: () => void;
  collapse: () => void;
};

export function BoutCard(props: BoutCardProps) {
  return props.single && props.bout.status === 'finished' && props.bout.recording
    ? <RecordingCard {...props} /> : <Card {...props} />;
}

// Управление архивом нужно одной открытой схватке, а не каждому превью в ленте.
function RecordingCard(props: BoutCardProps) {
  const recording = usePlayback(props.bout.recording?.hlsUrl, props.expanded, !props.wide, props.sound ? 1 : 0);
  return <Card {...props} recording={recording} />;
}

function Card({
  eventId, partner, bout, active, visible, warm, sound, onSound, onAccessChanged, expanded, onReady, expand, collapse,
  sidePanel, timeline, onStall, onPosition, venueName, recording, sidebar,
}: BoutCardProps & { recording?: ReturnType<typeof usePlayback> }) {
  const { hlsUrl, thumbnailUrl, viewMode, chat } = boutMedia(bout);
  const feedPlayer = useRef<MatPlayerHandle>(null);
  const player = recording?.player ?? feedPlayer;
  const recordedTiming = bout.status === 'finished' && !!bout.endedAt && bout.recording?.hasTiming;
  const [position, setPosition] = useState(0);
  const timed = bout.status === 'live' ? latestTiming(timeline, bout.id) : undefined;
  const chatDialog = useRef<HTMLDialogElement>(null);
  const [back, setBack] = useState(false);
  const [restart, setRestart] = useState(0);
  const [replay, setReplay] = useState<{ src: string; start: number; end?: number }>();
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState<string>();
  const muted = !sound || audioBlocked;
  // Скрытая вкладка сохраняет диалог и позицию записи, но отключает прямой эфир.
  const keepPlayer = warm || (active && (visible || bout.status === 'finished'));
  const playback = active && visible && !back ? 'active' : keepPlayer ? 'preload' : 'idle';
  const chatAvailable = Boolean(chat);

  useEffect(() => {
    setBack(false);
  }, [active, bout.status]);

  useEffect(() => {
    setAudioBlocked(false);
    setPosition(0);
  }, [active, hlsUrl]);

  useEffect(() => {
    if (chatOpen && (!chatAvailable || !active)) chatDialog.current?.close();
  }, [chatAvailable, chatOpen, active]);

  function playRecording(start: number, end?: number) {
    if (!active || !hlsUrl || bout.status !== 'finished') return;
    // После конца записи или ошибки VenueVideo уже размонтировал плеер.
    if (!player.current?.getVideoElement()) setRestart((value) => value + 1);
    recording?.setPaused(false);
    setReplay({ src: hlsUrl, start, end });
    setBack(false);
  }

  useLayoutEffect(() => {
    if (!replay) return;
    if (!active || back || hlsUrl !== replay.src) {
      setReplay(undefined);
      return;
    }
    const video = player.current?.getVideoElement();
    if (!video) return;
    // Возвращаясь с оборота, задаём позицию до play(). Иногда WebKit подтверждает
    // seeked на старом кадре. Повторяем один раз, пока зритель сам не сдвинул бегунок.
    let waiting = false;
    const seeked = () => {
      waiting = false;
      if (Math.abs(video.currentTime - replay.start) > .5) player.current?.seekTo(replay.start);
    };
    const seek = () => {
      video.addEventListener('seeked', seeked, { once: true });
      player.current?.seekTo(replay.start);
      waiting = video.seeking;
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata', seek, { once: true });
    const checkEnd = () => {
      if (!waiting && !video.seeking && replay.end !== undefined && video.currentTime >= replay.end) setBack(true);
    };
    const finish = () => setBack(true);
    if (replay.end !== undefined) {
      video.addEventListener('timeupdate', checkEnd);
      video.addEventListener('ended', finish);
    }
    return () => {
      video.removeEventListener('loadedmetadata', seek);
      video.removeEventListener('seeked', seeked);
      video.removeEventListener('timeupdate', checkEnd);
      video.removeEventListener('ended', finish);
    };
  }, [active, back, hlsUrl, replay]);

  function toggleSound() {
    const video = player.current?.getVideoElement();
    if (video) {
      video.muted = !muted;
      video.volume = muted ? 1 : 0;
      if (muted) video.play().catch(() => {});
    }
    setAudioBlocked(false);
    onSound(muted);
  }

  const right = viewMode === 'cam2' || viewMode === 'cam4';
  const bottom = viewMode === 'cam3' || viewMode === 'cam4';
  const pending = thumbnailUrl && thumbnailUrl !== failedThumbnailUrl ? (
    <div className="absolute inset-0 overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt=""
        className={`absolute max-w-none object-cover ${viewMode === 'multicam' ? 'size-full' : 'size-[200%]'}`}
        style={{
          left: right ? '-100%' : 0,
          top: bottom ? '-100%' : 0,
          objectPosition: viewMode === 'multicam' ? 'center' : `${right ? 75 : 25}% ${bottom ? 75 : 25}%`,
        }}
        src={thumbnailUrl}
        onError={() => setFailedThumbnailUrl(thumbnailUrl)}
      />
    </div>
  ) : null;

  function renderFrame(media: ReactNode, showVideo: boolean) {
    const overlays = <>
      {showVideo && bout.recording?.partial && (
        <span className="pointer-events-none absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-[max(0.5rem,env(safe-area-inset-left))] rounded-md bg-black/75 px-2 py-1 text-xs font-medium text-white">
          Запись до обрыва
        </span>
      )}
      {showVideo && active && timed && timeline && <TimingOverlay
        timeline={timeline} player={player} bottom={expanded || !!partner} boutId={bout.id}
        venueName={venueName} onPosition={onPosition} />}
      {showVideo && active && !back && recordedTiming && <TimingFrame player={player} split={!!recording}>
        <RecordingOverlay eventId={eventId} bout={bout} position={recording?.time.position ?? position} bottom={!!partner} />
      </TimingFrame>}
      {!back && partner && (active || warm) && (
        <div className={`bout-partner absolute left-2 ${expanded && !recording ? 'top-[calc(4rem+env(safe-area-inset-top))]' : 'top-2'}`}>
          <PartnerLogo partner={partner} />
        </div>
      )}
    </>;
    const details = back && active && (
      <BoutCardBack eventId={eventId} bout={bout} partner={partner} play={playRecording} standalone={!!recording} />
    );
    if (recording) return <BoutRecordingView eventId={eventId} bout={bout} venueName={venueName} active={active}
      playback={recording} ready={showVideo} toggleScreen={expanded ? collapse : expand}
      sidebar={sidebar} back={details} flip={() => setBack(!back)} onSeek={() => setReplay(undefined)}>
      {media}{overlays}
    </BoutRecordingView>;

    // В свёрнутой горизонтальной ленте подгоняем ширину видео 16:9 под
    // высоту article. Справа оставляем место для табло, пяти кнопок и зазора.
    const compactLayout = showVideo && !back ? `landscape:max-lg:grid landscape:max-lg:grid-cols-[minmax(0,1fr)_16.25rem]
      landscape:max-lg:items-center landscape:max-lg:gap-2 landscape:max-lg:max-w-[calc(177cqh+16.75rem)]` : '';
    const inlineMedia = showVideo ? `aspect-video lg:col-start-1 lg:row-start-1
      landscape:max-lg:col-start-1 landscape:max-lg:row-span-2 landscape:max-lg:row-start-1` : '';
    const expandedMedia = showVideo ? 'relative h-full' : `grid h-full items-center overflow-y-auto
      pt-[calc(3.5rem+env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]
      pl-[env(safe-area-inset-left)] pr-[calc(4rem+env(safe-area-inset-right))]`;
    const frame = (
      <div className={back ? 'hidden' : expanded ? 'h-full' : showVideo && !sidePanel
        ? 'bout-frame flex flex-col gap-3 landscape:max-lg:contents lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-center'
        : ''}>
        {showVideo && !expanded && !sidePanel && (
          <BoutVideoScore eventId={eventId} bout={bout} active={active} timing={timed} venueName={venueName} />
        )}
        <div data-bout-media={expanded ? 'full' : 'inline'}
          className={expanded ? expandedMedia : `relative overflow-hidden rounded-xl bg-zinc-900 ${inlineMedia}`}>
          <div className={showVideo ? 'h-full' : ''}>{media}</div>
          {overlays}
        </div>
      </div>
    );
    const canPlay = active && showVideo && !back;
    return <div className={expanded ? 'relative h-full' : sidePanel && showVideo && !back
      ? 'flex w-full max-w-[max(24rem,calc(177cqh_-_7rem))] flex-col gap-4'
      : `flex w-full max-w-3xl
      lg:max-w-[min(100%,calc(155dvh_-_8rem))] flex-col gap-3 sm:gap-4 ${compactLayout}`}>
      {frame}
      {details && (
        <div className={expanded ? `grid h-full items-center overflow-y-auto pt-[calc(3.5rem+env(safe-area-inset-top))]
          pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))]
          pr-[calc(4rem+env(safe-area-inset-right))]` : ''}>
          {details}
        </div>
      )}
      {expanded && (
        <div className="bout-overlay-header absolute inset-x-0 top-0 flex items-center gap-1 bg-black/70 pb-1 sm:gap-3
          pl-[max(0.25rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]
          pt-[max(0.25rem,env(safe-area-inset-top))]">
          <Action label="Закрыть полноэкранный режим" onClick={active ? collapse : undefined}><CaretLeft size={22} /></Action>
          {showVideo && !timed && !recordedTiming && <div className="min-w-0 flex-1">
            <VideoScore bout={bout} active={active} venueName={venueName} />
            <BoutResult bout={bout} />
          </div>}
        </div>
      )}
      <div className={expanded
        ? `bout-overlay-actions absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] right-[max(0.5rem,env(safe-area-inset-right))]
          flex flex-col gap-2 [@media(max-height:280px)]:flex-row`
        : 'bout-actions flex justify-center gap-2.5'} aria-label="Действия со схваткой">
        <BoutLike eventId={eventId} bout={bout} active={active} />
        <Action label="Чат турнира" onClick={active && chat ? () => {
          chatDialog.current?.showModal();
          setChatOpen(true);
        } : undefined}><ChatCircle size={20} /></Action>
        <Action label={back ? 'К схватке' : 'О схватке'} pressed={back} onClick={active ? () => setBack(!back) : undefined}>
          <ArrowsClockwise size={20} />
        </Action>
        <Action label={muted ? 'Включить звук' : 'Выключить звук'} onClick={canPlay ? toggleSound : undefined}>
          {muted ? <SpeakerSlash size={20} /> : <SpeakerHigh size={20} />}
        </Action>
        {!expanded && <Action label="На весь экран" onClick={canPlay ? expand : undefined}>
          <ArrowsOut size={20} />
        </Action>}
      </div>
    </div>;
  }

  return (
    <>
      <BoutCardMedia
        key={restart}
        eventId={eventId}
        bout={bout}
        cover={expanded && !recording}
        standaloneRecording={!!recording}
        onReady={onReady}
        onStall={onStall}
        timeline={timeline}
        playback={playback}
        controls={recording ? { paused: recording.paused, onTimeUpdate: recording.media.onTimeUpdate,
          onQualityChange: recording.media.onQualityChange }
          : active && recordedTiming ? { paused: false, onTimeUpdate: setPosition } : undefined}
        volume={recording?.volume ?? (muted ? 0 : 1)}
        playerRef={player}
        pending={pending ?? (timed ? <div className="grid h-full place-items-center">Загружаем эфир…</div> : null)}
        onMutedFallback={recording?.media.onMutedFallback ?? (() => setAudioBlocked(true))}
        renderFrame={renderFrame}
      />

      {!recording && <dialog
        ref={chatDialog}
        className={`viewer-page bout-chat max-h-none max-w-none backdrop:bg-black/70 ${expanded
          ? 'ml-auto mr-0 h-dvh w-[min(100%,24rem)] pb-[env(safe-area-inset-bottom)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]'
          : 'w-[min(calc(100%-2rem),30rem)] rounded-3xl'}`}
        aria-label="Чат турнира"
        onClose={() => setChatOpen(false)}
      >
        <div className={`flex flex-col ${expanded ? 'h-full' : 'h-[min(65dvh,28rem)]'}`}>
          <div className="flex items-center justify-between border-b px-3 py-1.5">
            <span className="font-semibold">Чат турнира</span>
            <Action label="Закрыть чат" onClick={() => chatDialog.current?.close()}><X size={19} /></Action>
          </div>
          <div className="min-h-0 flex-1">
            {chatOpen && chat && active && <Chat {...chat} eventId={eventId} onAccessChanged={onAccessChanged} />}
          </div>
        </div>
      </dialog>}
    </>
  );
}
