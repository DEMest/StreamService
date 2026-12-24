'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowsClockwise, ChatCircle, CornersIn, X } from '@phosphor-icons/react';
import { useSwipeTurn } from '@/hooks/useSwipeTurn';
import { useFullscreenFrame } from '@/hooks/usePlayerScreen';
import type { ApiSchemas } from '@/lib/api';
import { stageLabel } from '@/lib/catalog';
import { AthleteFace } from './AthleteFace';
import { BoutElapsedTime } from './BoutCardMedia';
import { BoutComments } from './BoutComments';
import { BoutLike } from './BoutLike';
import { BoutResult } from './BoutResult';
import { PlayerControls, type usePlayback } from './PlayerControls';
import styles from './BoutRecordingView.module.css';

type Bout = ApiSchemas['BoutCardDto'];

export function BoutRecordingView({
  eventId, bout, venueName, active, playback, ready, sidebar, back, flip, toggleScreen, onSeek, children,
}: {
  eventId: string; bout: Bout; venueName?: string | null; active: boolean;
  playback: ReturnType<typeof usePlayback>; ready: boolean;
  sidebar?: ReactNode; back: ReactNode; children: ReactNode;
  flip: () => void; toggleScreen: () => void; onSeek: () => void;
}) {
  const { full, compact, show } = playback;
  const { frame, request } = useFullscreenFrame(full, toggleScreen);
  const [discuss, setDiscuss] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const modal = compact;
  const swipe = useSwipeTurn(flip);
  const details = !!back;
  const visible = ready && !details;
  useEffect(() => { if (visible) show(); }, [visible, show]);
  useEffect(() => {
    if (!active) setDiscuss(false);
    if (!discuss || !modal) return;
    const sheet = dialog.current;
    sheet?.showModal();
    return () => sheet?.close();
  }, [discuss, modal, active]);

  const venue = venueName || `Ковёр ${bout.venueNumber}`;
  const meta = [stageLabel(bout.stage, true), venue, bout.weightClass].filter(Boolean).join(' · ');
  const actions = <div className={styles.actions}>
    <BoutLike eventId={eventId} bout={bout} active={active} />
    <button type="button" aria-label="Комментарии" aria-expanded={discuss} aria-haspopup={modal ? 'dialog' : undefined}
      onClick={() => setDiscuss(!discuss)}>
      <ChatCircle size={20} aria-hidden /><span>Комментарии</span>
    </button>
  </div>;
  const comments = discuss && <div className={styles.discussion}>
    <header>
      <h2>Комментарии</h2>
      <button type="button" aria-label="Закрыть комментарии" onClick={() => setDiscuss(false)}><X size={20} /></button>
    </header>
    <BoutComments eventId={eventId} boutId={bout.id} />
  </div>;

  return <div ref={frame} data-bout-recording className={full ? styles.full : styles.recording}
    data-sections={!!sidebar || undefined} data-comments={discuss && !modal || undefined}>
    {sidebar}
    <div data-bout-media={full ? 'full' : 'inline'} className={styles.media} {...swipe} {...playback.surface}>
      <div hidden={details} className={styles.video}
        onClick={visible ? e => playback.onVideoClick(e, playback.togglePause) : undefined}>
        {children}
        {visible && <PlayerControls playback={playback} toggleScreen={() => {
          if (!full) request();
          toggleScreen();
        }} onSeek={onSeek}>
          {full && actions}
        </PlayerControls>}
      </div>
      {details && <div className={styles.back}>{back}</div>}
      <button className={styles.flip} type="button" aria-label={details ? 'К схватке' : 'О схватке'}
        aria-expanded={details} onClick={flip}>
        <ArrowsClockwise weight="bold" size={18} aria-hidden />{details ? 'К видео' : 'Перевернуть'}
      </button>
      {full && !visible && <button className={styles.exit} type="button"
        aria-label="Выйти из полноэкранного режима" onClick={toggleScreen}><CornersIn size={22} /></button>}
    </div>

    {!full && <div className={styles.result}>
      <div className={styles.meta}><span title={meta}>{meta}</span>{actions}</div>
      <div className={styles.pair}>
        <AthleteFace eventId={eventId} athlete={bout.redAthlete} label={bout.redLabel} fullName red />
        <div className={styles.score}>
          <strong aria-label={`Счёт ${bout.redScore} : ${bout.blueScore}`}>
            {bout.redScore} <span>:</span> {bout.blueScore}
          </strong>
          <BoutElapsedTime {...bout} />
        </div>
        <AthleteFace eventId={eventId} athlete={bout.blueAthlete} label={bout.blueLabel} fullName />
      </div>
      <BoutResult bout={bout} />
    </div>}
    {comments && (modal
      ? <dialog className={styles.sheet} ref={dialog} aria-label="Комментарии к схватке"
          onCancel={() => setDiscuss(false)}
          onClick={e => { if (e.target === e.currentTarget) setDiscuss(false); }}>{comments}</dialog>
      : <aside aria-label="Комментарии к схватке" className={styles.panel}>{comments}</aside>)}
  </div>;
}
