'use client';

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { CaretLeft, CaretRight, SquaresFour } from '@phosphor-icons/react';
import { useCameraZoom } from '@/hooks/useCameraZoom';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import { useHorizontalSwipe } from '@/hooks/useSwipeTurn';
import { useMultiviewPlayback } from '@/hooks/useMultiviewPlayback';
import { QUAD, venueViewMode } from '@/lib/bout-media';
import { computeCanvasLayout, tileStyle, TILE_ASPECT } from '@/lib/canvas-layout-presets';
import { cameraPages, groupSources, type Preset } from '@/lib/viewer-layout';
import type { MatPlayerHandle } from './MatPlayer';
import { PlayerControls } from './PlayerControls';
import { VenueVideo } from './VenueVideo';
import { TimingFrame, TimingRegion } from './WatchTiming';
import styles from './TournamentMultiview.module.css';

type Camera = { id: string; number: number; hlsUrl: string | null; quad?: number | null };
const cameraName = (camera: Camera) => `Камера ${camera.number}`;

// Храним только миниатюры текущей группы. При возвращении в сетку они
// заполняют плитки, пока браузер загружает первые кадры соседних потоков.
function stillFrame(video: HTMLVideoElement | null | undefined, quad?: number | null) {
  if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) return;
  const mode = venueViewMode(quad ?? null);
  const [x, y] = mode === 'multicam' ? [0, 0] : QUAD[mode];
  const parts = mode === 'multicam' ? 1 : 2;
  const w = video.videoWidth / parts;
  const h = video.videoHeight / parts;
  const scale = Math.min(320 / w, 180 / h, 1);
  const frame = document.createElement('canvas');
  frame.width = Math.round(w * scale);
  frame.height = Math.round(h * scale);
  const ctx = frame.getContext('2d');
  if (!ctx) return;
  try {
    ctx.drawImage(video, x * w, y * h, w, h, 0, 0, frame.width, frame.height);
  } catch {
    // Поток мог завершиться в момент выбора камеры.
    return;
  }
  return <canvas aria-hidden="true" className="h-full w-full object-contain" width={frame.width} height={frame.height}
    ref={node => { node?.getContext('2d')?.drawImage(frame, 0, 0); }} />;
}

export function useMultiview<T extends Camera>(items: T[], {
  desktop, initial, mini, onSelect,
}: {
  desktop: boolean;
  initial?: number;
  mini?: 'posters' | 'bouts';
  onSelect?: (camera: T) => void;
}) {
  const cameras = items.filter((v): v is T & { hlsUrl: string } => !!v.hlsUrl);
  const [camera, setCamera] = useState(() => cameras.find(v => v.number === initial)?.id);
  const [audioUrl, setAudioUrl] = useState<string>();
  const focus = cameras.find(v => v.id === camera);
  const audible = cameras.find(v => v.hlsUrl === audioUrl);
  const lostAudio = !!audioUrl && !audible;
  const active = focus ?? audible ?? cameras[0];
  const lead = active?.hlsUrl;
  // Привязываемся к выбранному потоку, чтобы поворот устройства или обновление
  // списка каналов не сбросили зрителя в начало и не включили другой звук.
  const pages = cameraPages(cameras, !desktop, v => v.hlsUrl);
  const page = Math.max(0, pages.findIndex(group => group.includes(active)));
  const current = pages[page];
  const zoom = useCameraZoom(mini ? undefined : focus?.id);
  const [stills, setStills] = useState<Map<string, ReactNode>>();
  useEffect(() => {
    if (!focus?.id && !zoom.moving) setStills(undefined);
  }, [focus?.id, zoom.moving]);
  const resetFocus = useCallback(() => {
    zoom.finish();
    setCamera(undefined);
  }, [zoom.finish]);
  // Пока камера приближается, соседние потоки ещё видны. Сохраняем их до конца движения.
  const single = mini || (focus && !zoom.moving);
  const sources = groupSources(single && active ? [active] : current, v => v.hlsUrl);
  const urls = Array.from(sources.keys());
  const screen = usePlayerScreen(!desktop && !mini && !!lead);
  const { playback, controlsFor } = useMultiviewPlayback(urls, lead, screen.full, !desktop);
  useEffect(() => {
    if (lostAudio || mini === 'bouts') playback.setVolume(0);
    if (lostAudio || (!audioUrl && lead)) setAudioUrl(lead);
  }, [lostAudio, mini, lead, audioUrl, playback.setVolume]);
  useEffect(() => {
    if (camera && !focus) setCamera(undefined);
  }, [camera, focus]);

  function select(next?: T) {
    const moving = current.length > 1 ? zoom.prepare(next?.id) : zoom.finish();
    if (moving && next && sources.size > 1) {
      const frames = new Map<string, ReactNode>();
      sources.forEach((group, url) => {
        if (url === next.hlsUrl) return;
        const video = controlsFor(url).playerRef.current?.getVideoElement();
        frames.set(url, stillFrame(video, group.length === 1 ? group[0].quad : null));
      });
      setStills(frames);
    }
    setCamera(next?.id);
    if (next?.hlsUrl) setAudioUrl(next.hlsUrl);
    if (next) onSelect?.(next);
  }
  function showPage(index: number) {
    const first = pages[index]?.[0];
    if (!first) return;
    if (index === page) return select();
    resetFocus();
    setAudioUrl(first.hlsUrl);
    onSelect?.(first);
  }

  return {
    active, focus, lead, desktop, mini, screen, playback, controlsFor, cameras, sources, zoom,
    muted: lostAudio || mini === 'bouts', select, resetFocus,
    pages, page, current, showPage, stills: !focus && zoom.moving ? stills : undefined,
  };
}

type Props<T extends Camera> = {
  view: ReturnType<typeof useMultiview<T>>;
  preset?: Preset;
  name: (camera: T) => string;
  allLabel: string;
  waiting?: string;
  menuInset?: number;
  miniLink?: ReactNode;
  renderOverlay: (camera: T, player: RefObject<MatPlayerHandle>) => ReactNode;
  banner?: ReactNode;
  fullscreenControls?: ReactNode;
  children?: ReactNode;
};

export function MultiviewPlayer<T extends Camera>({
  view, preset, name, allLabel, waiting = 'Ожидаем видео…', menuInset, miniLink, renderOverlay, banner, fullscreenControls, children,
}: Props<T>) {
  const { cameras, sources, current, pages, page, focus, select, showPage, screen, playback, desktop, mini } = view;
  const paged = !mini && pages.length > 1;
  const layout = computeCanvasLayout(sources.size, { isMobile: !desktop, preset });
  const swipe = useHorizontalSwipe(
    target => !target.closest('.player-controls, input, select'),
    (direction, x) => {
      if (menuInset && x <= menuInset && direction > 0) return;
      showPage(page - direction);
    },
  );

  return <>
    <div className={styles.stage} data-menu-swipe="" data-paged={paged || undefined}
      style={{ aspectRatio: focus ? TILE_ASPECT : layout.aspect }} {...(paged && swipe)} {...playback.surface}
      onClick={mini ? undefined : playback.onVideoClick}>
      <div ref={view.zoom.grid} className={styles.grid} data-count={sources.size} data-preset={sources.size > 1 ? preset : undefined}
        style={{ '--grid-aspect': layout.aspect } as CSSProperties}>
        {Array.from(sources, ([url, group], i) => {
          const first = group[0];
          const split = group.length > 1;
          const mode = split ? 'multicam' : first.quad ? venueViewMode(first.quad) : 'single';
          const label = group.map(name).join(', ');
          const sound = url === view.lead && !view.muted ? playback.volume : 0;
          const binding = view.controlsFor(url);
          return <section key={url} aria-label={label} className={styles.video}
            style={tileStyle(layout.tiles[i], layout.aspect)}>
            <VenueVideo {...binding} src={url} viewMode={mode}
              pending={view.stills?.get(url)}
              active volume={sound} onMutedFallback={() => { if (sound) playback.setVolume(0); }}
              fallback={<p className={styles.waiting}>{waiting}</p>} />
            {miniLink}
            <TimingFrame player={binding.playerRef} split={split}>
              {group.map(item => <TimingRegion key={item.id} quad={split ? item.quad : undefined}>
                {!mini && <button type="button" data-camera-id={item.id}
                  className={`pointer-events-auto absolute inset-0 w-full ${cameras.length === 1 ? ''
                    : focus === item ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
                  aria-label={cameras.length === 1 ? `Управление · ${label}`
                    : focus === item ? `Вернуть ${allLabel.toLowerCase()}` : `Развернуть · ${name(item)}`}
                  onClick={event => playback.onVideoClick(event, () => {
                    if (cameras.length === 1) playback.togglePause();
                    else select(focus === item ? undefined : item);
                  })} />}
                {renderOverlay(item, binding.playerRef)}
              </TimingRegion>)}
            </TimingFrame>
          </section>;
        })}
      </div>
      {banner}
      {!mini && <PlayerControls playback={playback} live toggleScreen={screen.toggle}>
        {screen.full && cameras.length > 1 && <label className="player-setting">
          <SquaresFour />
          <select aria-label="Выбор камеры" value={focus?.id ?? (paged ? `group:${page}` : '')}
            onChange={event => {
              const { selectedIndex, value } = event.target;
              if (paged && selectedIndex < pages.length) showPage(selectedIndex);
              else select(cameras.find(item => item.id === value));
            }}>
            {paged ? pages.map((_, index) =>
              <option key={index} value={`group:${index}`}>Группа {index + 1} из {pages.length}</option>
            ) : <option value="">{allLabel}</option>}
            {cameras.map(item => <option key={item.id} value={item.id}>{cameraName(item)}</option>)}
          </select>
        </label>}
        {fullscreenControls}
      </PlayerControls>}
    </div>
    {!mini && <div className={styles.switcher}>
      <div role="group" aria-label="Камеры" className={styles.cameras} data-many={current.length > 4 || undefined}>
        {cameras.length > 1 && <>
          <button aria-label={allLabel} aria-pressed={!focus} onClick={() => select()}>
            <SquaresFour weight="fill" />{desktop && allLabel}
          </button>
          <div className={styles.choices}>
            {current.map(item => <button key={item.id} aria-label={cameraName(item)}
              title={name(item)} aria-pressed={focus === item} onClick={() => select(item)}>
              {cameraName(item)}
            </button>)}
          </div>
        </>}
      </div>
      {paged && <div role="group" aria-label="Группы камер" className={styles.pages}>
        <button aria-label="Предыдущие камеры" disabled={!page} onClick={() => showPage(page - 1)}><CaretLeft /></button>
        <span aria-live="polite">{page + 1} / {pages.length}</span>
        <button aria-label="Следующие камеры" disabled={page === pages.length - 1}
          onClick={() => showPage(page + 1)}><CaretRight /></button>
      </div>}
      {children}
    </div>}
  </>;
}
