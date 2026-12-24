'use client';

import {
  useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode,
} from 'react';
import { CornersIn, CornersOut, GearSix, Pause, Play, SpeakerHigh, SpeakerLow, SpeakerSlash } from '@phosphor-icons/react';
import { formatTime } from '@/lib/playback';
import type { MatPlayerHandle } from './MatPlayer';

export function usePlayback(
  url: string | null | undefined, full: boolean, compact: boolean, initialVolume = 1,
  qualitySource: string | null | undefined = url,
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
  const [visible, setVisible] = useState(false);
  const mouseInside = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const show = useCallback(() => {
    clearTimeout(timer.current);
    setVisible(true);
    if ((!mouseInside.current || full) && !paused && !menu) {
      timer.current = setTimeout(() => setVisible(false), mouseInside.current ? 1000 : 3400);
    }
  }, [full, paused, menu]);
  useEffect(() => {
    if (visible) show();
    return () => clearTimeout(timer.current);
  }, [show, visible, url]);

  useEffect(() => {
    setTime({ position: 0, end: 0, start: 0 });
    setAtLive(true);
    setPaused(false);
    setBuffering(false);
  }, [url]);

  // При смене камеры сбрасываем только выбор ступени, сохраняя перемотку и паузу.
  useEffect(() => {
    setQuality(-1);
    setActive(-1);
    setMenu(false);
  }, [qualitySource]);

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
  function hide() {
    clearTimeout(timer.current);
    setMenu(false);
    setVisible(false);
  }
  // В узком окне тоже есть мышь, а на большом планшете — касания.
  // Pointer events не дублируют наведение синтетическими mouse-событиями после тапа.
  function hover(event: PointerEvent) {
    const entered = !mouseInside.current;
    mouseInside.current = event.pointerType === 'mouse';
    if (mouseInside.current && (entered || full || !visible)) show();
  }
  function leave(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    mouseInside.current = false;
    hide();
  }
  function onVideoClick(event: MouseEvent, activate?: () => void) {
    event.stopPropagation();
    setMenu(false);
    // Клик мышью и активацию кнопки с клавиатуры передаём выбранному ковру.
    if (mouseInside.current || event.detail === 0) activate?.();
    else if (visible) hide();
    else show();
  }

  return {
    player, compact, full, visible, show, buffering, time, atLive, volume, paused,
    surface: { onPointerEnter: hover, onPointerMove: hover, onPointerLeave: leave },
    onVideoClick,
    setVolume, toggleMute, togglePause, setPaused, setAtLive, quality, active, changeQuality, menu, setMenu,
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
  return <div className="player-time" onClick={event => event.stopPropagation()}>
    <span>{formatTime(elapsed)}</span>
    <div className="player-seek" style={style} data-dragging={!!drag || undefined}>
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
    </div>
    <span>{formatTime(length)}</span>
  </div>;
}

export function PlayerControls({ playback, toggleScreen, live, children, onSeek }: {
  playback: ReturnType<typeof usePlayback>; toggleScreen: () => void; live?: boolean; children?: ReactNode;
  onSeek?: () => void;
}) {
  const { player, compact, full, paused, volume, quality, active, menu, time, visible, show } = playback;
  const levels = player.current?.getQualityLevels() ?? [];
  const label = quality === -1 ? levels[active] ? `Авто (${levels[active].name})` : 'Авто' : levels[quality]?.name;
  const VolumeIcon = volume === 0 ? SpeakerSlash : volume <= .5 ? SpeakerLow : SpeakerHigh;
  const options = [{ index: -1, name: 'Авто' }, ...levels];
  return <div className="player-controls" data-visible={visible} onPointerDown={show}
    onKeyDownCapture={event => {
      // Первый Escape закрывает выбор камеры или качества, сохраняя полноэкранный режим.
      if (event.key === 'Escape' && event.target instanceof HTMLOptionElement) event.stopPropagation();
    }}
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
    <PlayerProgress time={time} live={live} show={show} seek={position => {
      onSeek?.();
      player.current?.seekTo(position);
      playback.media.onTimeUpdate(position, time.end, !!live, time.start);
    }} />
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
  </div>;
}
