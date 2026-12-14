'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowsClockwise, ArrowsOut, CaretLeft, ChatCircle, Heart, SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { boutMedia } from '@/lib/bout-media';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { BoutCardMedia, BoutElapsedTime } from './BoutCardMedia';
import { Chat } from './Chat';
import type { MatPlayerHandle } from './MatPlayer';

type Bout = ApiSchemas['BoutCardDto'];
type Athlete = Bout['redAthlete'];

function AthleteFace({ athlete, red }: { athlete: Athlete; red?: boolean }) {
  const [photoFailed, setPhotoFailed] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <div className={`relative grid size-12 place-items-center overflow-hidden rounded-full border-2 text-sm font-bold sm:size-16 landscape:max-lg:size-9 ${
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

function VideoScore({ bout, active }: { bout: Bout; active: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap text-xs font-semibold sm:gap-4 sm:text-base">
      <span className={`rounded-lg px-1.5 py-1 text-center text-[10px] leading-tight sm:px-3 sm:text-sm ${
        bout.status === 'live' ? 'bg-red-600' : 'bg-zinc-700'}`}>
        {BOUT_STATUS_LABELS[bout.status]}<span className="hidden sm:inline"> · </span>
        <span className="block sm:inline">Ковёр {bout.venueNumber}</span>
      </span>
      <span className="flex-1 truncate text-right text-rose-200">{bout.redAthlete?.lastName || 'Красный'}</span>
      <span className="text-lg font-bold tabular-nums sm:text-3xl" aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
        {bout.redScore} : {bout.blueScore}
      </span>
      <span className="flex-1 truncate text-sky-200">{bout.blueAthlete?.lastName || 'Синий'}</span>
      <BoutElapsedTime {...bout} active={active} className="tabular-nums" />
    </div>
  );
}

export function BoutCard({
  bout, active, visible, warm, sound, onSound, onAccessChanged, expanded, autoExpand, expand, collapse,
}: {
  bout: Bout;
  active: boolean;
  visible: boolean;
  warm: boolean;
  sound: boolean;
  onSound: (enabled: boolean) => void;
  onAccessChanged: () => void;
  expanded: boolean;
  autoExpand: boolean;
  expand: () => void;
  collapse: () => void;
}) {
  const { hlsUrl, thumbnailUrl, viewMode, chat } = boutMedia(bout);
  const player = useRef<MatPlayerHandle>(null);
  const chatDialog = useRef<HTMLDialogElement>(null);
  const [back, setBack] = useState(false);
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
  }, [active, hlsUrl]);

  useEffect(() => {
    if (chatOpen && (!chatAvailable || !active)) chatDialog.current?.close();
  }, [chatAvailable, chatOpen, active]);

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
    // В свёрнутой горизонтальной ленте подгоняем ширину видео 16:9 под
    // высоту article. Справа оставляем место для табло, пяти кнопок и зазора.
    const compactLayout = showVideo ? `landscape:max-lg:grid landscape:max-lg:grid-cols-[minmax(0,1fr)_16.25rem]
      landscape:max-lg:items-center landscape:max-lg:gap-2 landscape:max-lg:max-w-[calc(177cqh+16.75rem)]` : '';
    const inlineMedia = showVideo ? `aspect-video lg:col-start-1 lg:row-start-1
      landscape:max-lg:col-start-1 landscape:max-lg:row-span-2 landscape:max-lg:row-start-1` : '';
    const expandedMedia = showVideo ? 'relative h-full' : `grid h-full items-center overflow-y-auto
      pt-[calc(3.5rem+env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]
      pl-[env(safe-area-inset-left)] pr-[calc(4rem+env(safe-area-inset-right))]`;
    const frame = (
      <div className={expanded ? 'h-full' : showVideo
        ? 'flex flex-col gap-3 landscape:max-lg:contents lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-center'
        : ''}>
        {showVideo && !expanded && (
          <div className="lg:col-start-2 lg:row-start-1 rounded-2xl border border-white/10 bg-zinc-900/80 px-3 py-2.5 sm:px-5 sm:py-4 landscape:max-lg:p-2">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
              <span className="text-zinc-300">Ковёр {bout.venueNumber}</span>
              <span className={bout.status === 'live' ? 'font-bold text-emerald-400' : 'text-zinc-400'}>
                {BOUT_STATUS_LABELS[bout.status]}
              </span>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
              <AthleteFace key={bout.redAthlete?.photoUrl} athlete={bout.redAthlete} red />
              <div className="flex flex-col items-center">
                <span className="whitespace-nowrap text-3xl font-bold tabular-nums sm:text-5xl landscape:max-lg:text-2xl"
                  aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
                  {bout.redScore} <span className="text-zinc-500">:</span> {bout.blueScore}
                </span>
                <BoutElapsedTime {...bout} active={active} className="text-xs tabular-nums text-zinc-400" />
              </div>
              <AthleteFace key={bout.blueAthlete?.photoUrl} athlete={bout.blueAthlete} />
            </div>
          </div>
        )}
        <div className={expanded ? expandedMedia : `relative overflow-hidden rounded-xl bg-zinc-900 ${inlineMedia}`}>
          <div className={showVideo ? 'h-full' : ''}>{media}</div>
          {back && (
            <div className="absolute inset-0 grid place-content-center gap-2 bg-zinc-900 p-4 text-center">
              <p className="font-semibold">{bout.redAthlete?.lastName ?? 'Красный угол'} — {bout.blueAthlete?.lastName ?? 'Синий угол'}</p>
              <p className="text-sm text-zinc-400">
                {[bout.sequence && `Схватка № ${bout.sequence}`, bout.weightClass].filter(Boolean).join(' · ') || `Ковёр ${bout.venueNumber}`}
              </p>
            </div>
          )}
        </div>
      </div>
    );
    const canPlay = active && showVideo && !back;
    return <div className={expanded ? 'relative h-full' : `flex w-full max-w-3xl
      lg:max-w-[min(100%,calc(155dvh_-_8rem))] flex-col gap-3 sm:gap-4 ${compactLayout}`}>
      {frame}
      {expanded && (
        <div className="absolute inset-x-0 top-0 flex items-center gap-1 bg-black/70 pb-1 sm:gap-3
          pl-[max(0.25rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]
          pt-[max(0.25rem,env(safe-area-inset-top))]">
          <Action label="Закрыть полноэкранный режим" onClick={active ? collapse : undefined}><CaretLeft size={22} /></Action>
          {showVideo && <VideoScore bout={bout} active={active} />}
        </div>
      )}
      <div className={expanded
        ? `absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] right-[max(0.5rem,env(safe-area-inset-right))]
          flex flex-col gap-2 [@media(max-height:280px)]:flex-row`
        : 'flex justify-center gap-2.5'} aria-label="Действия со схваткой">
        <Action label="Лайки пока недоступны"><Heart size={20} /></Action>
        <Action label="Чат ковра" onClick={active && chat ? () => {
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
        bout={bout}
        cover={expanded}
        onReady={autoExpand ? expand : undefined}
        playback={playback}
        volume={muted ? 0 : 1}
        playerRef={player}
        pending={pending}
        onMutedFallback={() => setAudioBlocked(true)}
        renderFrame={renderFrame}
      />

      <dialog
        ref={chatDialog}
        className={`max-h-none max-w-none bg-surface-elevated text-zinc-100 backdrop:bg-black/70 [&_input]:min-w-0 [&_input]:text-base ${expanded
          ? 'ml-auto mr-0 h-dvh w-[min(100%,24rem)] pb-[env(safe-area-inset-bottom)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]'
          : 'w-[min(calc(100%-2rem),30rem)] rounded-2xl'}`}
        aria-label="Чат ковра"
        onClose={() => setChatOpen(false)}
      >
        <div className={`flex flex-col ${expanded ? 'h-full' : 'h-[min(65dvh,28rem)]'}`}>
          <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5">
            <span className="font-semibold">Чат · ковёр {bout.venueNumber}</span>
            <Action label="Закрыть чат" onClick={() => chatDialog.current?.close()}><X size={19} /></Action>
          </div>
          <div className="min-h-0 flex-1">
            {chatOpen && chat && active && <Chat {...chat} onAccessChanged={onAccessChanged} />}
          </div>
        </div>
      </dialog>
    </>
  );
}
