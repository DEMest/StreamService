'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CornersIn, CornersOut, GearSix, Pause, Play, SpeakerHigh, SpeakerLow, SpeakerSlash } from '@phosphor-icons/react';
import { formatTime } from '@/lib/playback';
import type { MatPlayerHandle } from './MatPlayer';

export function usePlayback(
  url: string | null | undefined, full: boolean, compact: boolean, initialVolume = 1,
) {
  const player = useRef<MatPlayerHandle>(null);
  const previousVolume = useRef(1);
  const [volume, setVolume] = useState(initialVolume);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [time, setTime] = useState({ position: 0, end: 0, start: 0 });
  const [atLive, setAtLive] = useState(true);
  const [quality, setQuality] = useState(-1);
  const [active, setActive] = useState(-1);
  const [menu, setMenu] = useState(false);
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const show = useCallback(() => {
    clearTimeout(timer.current);
    setVisible(true);
    if ((compact || full) && !paused && !menu) {
      timer.current = setTimeout(() => setVisible(false), compact ? 3400 : 1000);
    }
  }, [compact, full, paused, menu]);
  useEffect(() => {
    show();
    return () => clearTimeout(timer.current);
  }, [show, url]);

  useEffect(() => {
    setTime({ position: 0, end: 0, start: 0 });
    setAtLive(true);
    setQuality(-1);
    setActive(-1);
    setPaused(false);
    setMenu(false);
    setBuffering(false);
  }, [url]);

  const update = useCallback((position: number, end: number, live: boolean, start: number) => {
    setTime({ position, end, start });
    if (live) setAtLive(end - position <= 10);
  }, []);

  function toggleMute() {
    if (volume === 0) setVolume(previousVolume.current || 1);
    else {
      previousVolume.current = volume;
      setVolume(0);
    }
  }
  function togglePause() {
    if (paused) player.current?.play();
    else player.current?.pause();
    setPaused(!paused);
  }
  function changeQuality(index: number) {
    player.current?.setQualityLevel(index);
    setQuality(index);
    setMenu(false);
  }
  function tap() {
    setMenu(false);
    if (visible) setVisible(false);
    else show();
  }

  return {
    player, compact, full, visible, show, tap, buffering, time, atLive, volume, paused,
    onMouseMove: full && !compact ? show : undefined,
    setVolume, toggleMute, togglePause, setAtLive, quality, active, changeQuality, menu, setMenu,
    media: { ref: player, volume, onTimeUpdate: update, onQualityChange: setActive,
      onBuffering: setBuffering, onMutedFallback: () => setVolume(0) },
  };
}

type Progress = { position: number; start: number; end: number };

export function PlayerProgress({ time, live, seek, show }: {
  time: Progress; live?: boolean; seek: (position: number) => void; show?: () => void;
}) {
  // При перетаскивании фиксируем окно HLS. Новые сегменты и события timeupdate
  // не двигают точку под пальцем, а четыре камеры перематываются один раз.
  const [drag, setDrag] = useState<Progress>();
  const { start, end, position } = drag ?? time;
  const length = Math.max(0, end - start);
  const elapsed = Math.min(length, Math.max(0, position - start));
  const style = { '--played': `${length ? elapsed / length * 100 : 0}%` } as CSSProperties;
  function release() {
    if (!drag) return;
    if (time.end > time.start) seek(Math.min(time.end, Math.max(time.start, drag.position)));
    setDrag(undefined);
  }
  return <div className="player-seek" style={style} data-dragging={!!drag || undefined}
    onClick={event => event.stopPropagation()}>
    <input aria-label={live ? 'Позиция в эфире' : 'Позиция в записи'} type="range"
      min={start} max={Math.max(start, end)} step={.1} value={start + elapsed} disabled={!length}
      aria-valuetext={`${formatTime(elapsed)} из ${formatTime(length)}`}
      onPointerDown={() => { show?.(); setDrag(time); }}
      onPointerUp={release} onLostPointerCapture={release}
      onPointerCancel={() => setDrag(undefined)} onBlur={() => setDrag(undefined)}
      onChange={event => {
        const value = event.target.valueAsNumber;
        if (drag) setDrag({ ...drag, position: value });
        else if (Math.abs(value - position) >= .05) seek(value);
        show?.();
      }} />
    {drag && <output aria-hidden>{formatTime(elapsed)}</output>}
  </div>;
}

export function PlayerControls({ playback, toggleScreen, live, children }: {
  playback: ReturnType<typeof usePlayback>; toggleScreen: () => void; live?: boolean; children?: ReactNode;
}) {
  const { player, compact, full, paused, volume, quality, active, menu, time, visible, show } = playback;
  const levels = player.current?.getQualityLevels() ?? [];
  const label = quality === -1 ? levels[active] ? `Авто (${levels[active].name})` : 'Авто' : levels[quality]?.name;
  const VolumeIcon = volume === 0 ? SpeakerSlash : volume <= .5 ? SpeakerLow : SpeakerHigh;
  const options = [{ index: -1, name: 'Авто' }, ...levels];
  return <>
    <PlayerProgress time={time} live={live} show={show} seek={position => {
      player.current?.seekTo(position);
      playback.media.onTimeUpdate(position, time.end, !!live, time.start);
    }} />
    <div className="player-controls" data-visible={visible} onPointerDown={show}
      onFocus={show} onClick={event => event.stopPropagation()}>
      <button type="button" aria-label={paused ? 'Продолжить' : 'Пауза'} onClick={playback.togglePause}>
        {paused ? <Play weight="fill" /> : <Pause weight="fill" />}
      </button>
      {live && !playback.atLive && <button type="button" className="player-live" aria-label="Вернуться в эфир"
        onClick={() => {
          player.current?.seekToLive();
          if (paused) playback.togglePause();
          playback.setAtLive(true);
        }}>LIVE</button>}
      <div className="player-time">
        <span>{formatTime(Math.max(0, time.position - time.start))}</span>
        <span aria-hidden>/</span>
        <span>{formatTime(Math.max(0, time.end - time.start))}</span>
      </div>
      <input aria-label="Громкость" type="range" min={0} max={1} step={.01} value={volume}
        onChange={event => playback.setVolume(event.target.valueAsNumber)} />
      <button type="button" aria-label={volume ? 'Выключить звук' : 'Включить звук'} onClick={playback.toggleMute}>
        <VolumeIcon />
      </button>
      {children}
      {levels.length > 1 && (compact ? <label className="player-setting">
        <GearSix aria-hidden />
        <select aria-label="Качество видео" value={quality}
          onChange={event => playback.changeQuality(Number(event.target.value))}>
          {options.map(q => <option key={q.index} value={q.index}>{q.name}</option>)}
        </select>
      </label> : <div className="relative shrink-0">
        <button type="button" className="player-quality" aria-expanded={menu} onClick={() => playback.setMenu(!menu)}>
          <GearSix size={16} /><span>{label}</span>
        </button>
        {menu && <div className="quality-options">
          {options.map(q => <button key={q.index} type="button" aria-pressed={quality === q.index}
            onClick={() => playback.changeQuality(q.index)}>{q.name}</button>)}
        </div>}
      </div>)}
      <button type="button" aria-label={full ? 'Выйти из полноэкранного режима' : 'На весь экран'}
        onClick={toggleScreen}>
        {full ? <CornersIn /> : <CornersOut />}
      </button>
    </div>
  </>;
}
