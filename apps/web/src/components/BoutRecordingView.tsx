'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowsClockwise, ChatCircle, CornersIn } from '@phosphor-icons/react';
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
  const { full, show } = playback;
  const { frame, request } = useFullscreenFrame(full, toggleScreen);
  const [discussion, setDiscussion] = useState<'hidden' | 'requested' | 'open'>('hidden');
  const comments = useRef<HTMLElement>(null);
  const commentsId = useId();
  const swipe = useSwipeTurn(flip);
  const details = !!back;
  const visible = ready && !details;
  useEffect(() => { if (visible) show(); }, [visible, show]);
  useEffect(() => {
    if (!active) return setDiscussion('hidden');
    if (full || discussion !== 'requested') return;
    function reveal() {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      comments.current?.focus({ preventScroll: true });
      comments.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
      setDiscussion('open');
    }
    // В нативном полном экране браузер восстанавливает прокрутку при выходе.
    if (document.fullscreenElement && document.fullscreenElement === frame.current) {
      document.addEventListener('fullscreenchange', reveal, { once: true });
      return () => document.removeEventListener('fullscreenchange', reveal);
    }
    reveal();
  }, [active, discussion, full, frame]);

  const venue = venueName || `Ковёр ${bout.venueNumber}`;
  const meta = [stageLabel(bout.stage, true), venue, bout.weightClass].filter(Boolean).join(' · ');
  const actions = <div className={styles.actions}>
    <BoutLike eventId={eventId} bout={bout} active={active} />
    <button type="button" aria-label="Комментарии" aria-controls={discussion === 'hidden' ? undefined : commentsId}
      onClick={() => {
        if (full) toggleScreen();
        setDiscussion('requested');
      }}>
      <ChatCircle size={20} aria-hidden /><span>Комментарии</span>
    </button>
  </div>;
  return <div ref={frame} data-bout-recording className={full ? styles.full : styles.recording}
    data-sections={!!sidebar || undefined}>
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
    {discussion !== 'hidden' && <section id={commentsId} ref={comments} className={styles.discussion}
      tabIndex={-1} aria-label="Комментарии к схватке" hidden={full}>
      <h2>Комментарии</h2>
      <BoutComments eventId={eventId} boutId={bout.id} />
    </section>}
  </div>;
}
