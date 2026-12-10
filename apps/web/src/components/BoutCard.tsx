'use client';

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ArrowsClockwise, ArrowsOut, ChatCircle, Heart, SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { boutMedia } from '@/lib/bout-media';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { Chat } from './Chat';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';

type Bout = ApiSchemas['BoutCardDto'];
type Athlete = Bout['redAthlete'];

function AthleteFace({ athlete, red }: { athlete: Athlete; red?: boolean }) {
  const [photoFailed, setPhotoFailed] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <div className={`relative grid size-12 place-items-center overflow-hidden rounded-full border-2 text-sm font-bold sm:size-16 ${
        red ? 'border-rose-400 bg-rose-950 text-rose-100' : 'border-sky-400 bg-sky-950 text-sky-100'
      }`}>
        <span aria-hidden="true">{athlete ? `${athlete.firstName[0] ?? ''}${athlete.lastName[0] ?? ''}`.toUpperCase() : '—'}</span>
        {athlete?.photoUrl && !photoFailed && (
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="" src={athlete.photoUrl} className="absolute inset-0 size-full object-cover" onError={() => setPhotoFailed(true)} />
        )}
      </div>
      <span className="w-full break-words text-center text-sm font-semibold sm:text-base">
        {athlete?.lastName || (red ? 'Красный угол' : 'Синий угол')}
      </span>
    </div>
  );
}

function BoutTime({ startedAt, endedAt, active }: Pick<Bout, 'startedAt' | 'endedAt'> & { active: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active || !startedAt || endedAt) return;
    setNow(Date.now());
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(clock);
  }, [startedAt, endedAt, active]);

  const seconds = startedAt
    ? Math.max(0, Math.floor(((endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt)) / 1000))
    : 0;
  const time = [Math.floor(seconds / 60), seconds % 60].map((value) => String(value).padStart(2, '0')).join(':');
  return <time className="text-xs tabular-nums text-zinc-400" aria-label="Прошло с начала схватки">{time}</time>;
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
      className="grid size-11 shrink-0 place-items-center rounded-full bg-zinc-800 text-zinc-100 hover:enabled:bg-zinc-700 disabled:opacity-40"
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

function BoutVideo({ hlsUrl, thumbnailUrl, viewMode, active, muted, player, onMutedFallback }: {
  hlsUrl: string;
  thumbnailUrl: string | null;
  viewMode: ReturnType<typeof boutMedia>['viewMode'];
  active: boolean;
  muted: boolean;
  player: Ref<MatPlayerHandle>;
  onMutedFallback: () => void;
}) {
  const [hasFrame, setHasFrame] = useState(false);
  return (
    <>
      {thumbnailUrl && !hasFrame && (
        <div className="absolute inset-0 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt=""
            className={`absolute max-w-none object-cover ${viewMode === 'multicam' ? 'size-full' : 'size-[200%]'}`}
            style={{
              left: viewMode === 'cam2' || viewMode === 'cam4' ? '-100%' : 0,
              top: viewMode === 'cam3' || viewMode === 'cam4' ? '-100%' : 0,
            }}
            src={thumbnailUrl}
          />
        </div>
      )}
      <div className={`absolute inset-0 ${hasFrame ? '' : 'opacity-0'}`} data-video-ready={hasFrame}>
        <MatPlayer
          ref={player}
          streamUrl={hlsUrl}
          viewMode={viewMode}
          paused={!active}
          volume={active && !muted ? 1 : 0}
          onFirstFrame={() => setHasFrame(true)}
          onMutedFallback={onMutedFallback}
        />
      </div>
    </>
  );
}

export function BoutCard({ bout, active, warm, sound, onSound, onAccessChanged }: {
  bout: Bout;
  active: boolean;
  warm: boolean;
  sound: boolean;
  onSound: (enabled: boolean) => void;
  onAccessChanged: () => void;
}) {
  const { hlsUrl, thumbnailUrl, viewMode, chat } = boutMedia(bout);
  const player = useRef<MatPlayerHandle>(null);
  const chatDialog = useRef<HTMLDialogElement>(null);
  const [back, setBack] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const muted = !sound || audioBlocked;
  const canPlay = !!hlsUrl && (active || warm);

  useEffect(() => {
    if (chatOpen && (!hlsUrl || !active)) chatDialog.current?.close();
  }, [hlsUrl, chatOpen, active]);

  useEffect(() => {
    if (!expanded) return;
    if (!hlsUrl || !active) {
      setExpanded(false);
      return;
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setExpanded(false);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [active, expanded, hlsUrl]);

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

  return (
    <div className="flex w-full max-w-3xl flex-col gap-3 sm:gap-4">
      <div className="rounded-2xl border border-white/10 bg-zinc-900/80 px-3 py-2.5 sm:px-5 sm:py-4">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
          <span className="text-zinc-300">Ковёр {bout.venueNumber}</span>
          <span className={bout.status === 'live' ? 'font-bold text-emerald-400' : 'text-zinc-400'}>
            {BOUT_STATUS_LABELS[bout.status]}
          </span>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          <AthleteFace key={bout.redAthlete?.photoUrl} athlete={bout.redAthlete} red />
          <div className="flex flex-col items-center">
            <span className="whitespace-nowrap text-3xl font-bold tabular-nums sm:text-5xl" aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
              {bout.redScore} <span className="text-zinc-500">:</span> {bout.blueScore}
            </span>
            <BoutTime startedAt={bout.startedAt} endedAt={bout.endedAt} active={active} />
          </div>
          <AthleteFace key={bout.blueAthlete?.photoUrl} athlete={bout.blueAthlete} />
        </div>
      </div>

      {(hlsUrl || back) && <div className={expanded
        ? 'fixed inset-0 z-50 overflow-hidden bg-black'
        : 'relative aspect-video overflow-hidden rounded-xl bg-zinc-900'
      }>
        {canPlay && (
          <BoutVideo
            key={hlsUrl}
            hlsUrl={hlsUrl}
            thumbnailUrl={thumbnailUrl}
            viewMode={viewMode}
            player={player}
            active={active}
            muted={muted}
            onMutedFallback={() => setAudioBlocked(true)}
          />
        )}
        {back && (
          <div className="absolute inset-0 grid place-content-center gap-2 bg-zinc-900 p-4 text-center">
            <p className="font-semibold">{bout.redAthlete?.lastName ?? 'Красный угол'} — {bout.blueAthlete?.lastName ?? 'Синий угол'}</p>
            <p className="text-sm text-zinc-400">
              {[bout.sequence && `Схватка № ${bout.sequence}`, bout.weightClass].filter(Boolean).join(' · ') || `Ковёр ${bout.venueNumber}`}
            </p>
          </div>
        )}
        {expanded && (
          <button type="button" className="absolute right-4 top-4 rounded-full bg-zinc-800 p-3 text-white" aria-label="Закрыть полноэкранный режим" onClick={() => setExpanded(false)}>
            <X size={20} />
          </button>
        )}
      </div>}

      <div className="flex justify-center gap-2.5" aria-label="Действия со схваткой">
        <Action label="Лайки пока недоступны"><Heart size={20} /></Action>
        <Action label="Чат ковра" onClick={active && chat ? () => {
          chatDialog.current?.showModal();
          setChatOpen(true);
        } : undefined}><ChatCircle size={20} /></Action>
        <Action label={back ? 'К видео' : 'О схватке'} pressed={back} onClick={active ? () => setBack(!back) : undefined}>
          <ArrowsClockwise size={20} />
        </Action>
        <Action label={muted ? 'Включить звук' : 'Выключить звук'} onClick={active && hlsUrl ? toggleSound : undefined}>
          {muted ? <SpeakerSlash size={20} /> : <SpeakerHigh size={20} />}
        </Action>
        <Action label="На весь экран" onClick={active && hlsUrl && !back ? () => setExpanded(true) : undefined}>
          <ArrowsOut size={20} />
        </Action>
      </div>

      <dialog
        ref={chatDialog}
        className="w-[min(calc(100%-2rem),30rem)] max-w-none rounded-2xl bg-surface-elevated text-zinc-100 backdrop:bg-black/70"
        aria-label="Чат ковра"
        onClose={() => setChatOpen(false)}
      >
        <div className="flex h-[min(65dvh,28rem)] flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5">
            <span className="font-semibold">Чат · ковёр {bout.venueNumber}</span>
            <Action label="Закрыть чат" onClick={() => chatDialog.current?.close()}><X size={19} /></Action>
          </div>
          <div className="min-h-0 flex-1">
            {chatOpen && chat && active && <Chat {...chat} onAccessChanged={onAccessChanged} />}
          </div>
        </div>
      </dialog>
    </div>
  );
}
