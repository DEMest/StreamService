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
type CameraChange = { from: string; to: string; ready: boolean };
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
  desktop, initial, mini,
}: {
  desktop: boolean;
  initial?: number;
  mini?: 'posters' | 'bouts';
}) {
  const cameras = items.filter((v): v is T & { hlsUrl: string } => !!v.hlsUrl);
  const [camera, setCamera] = useState(() => cameras.find(v => v.number === initial)?.id);
  const [audioUrl, setAudioUrl] = useState<string>();
  const [change, setChange] = useState<CameraChange>();
  const [unavailable, setUnavailable] = useState<number>();
  const focus = cameras.find(v => v.id === camera);
  const audible = cameras.find(v => v.hlsUrl === audioUrl);
  const lostAudio = !!audioUrl && !audible;
  const active = focus ?? audible ?? cameras[0];
  const previous = !mini && change && focus?.id === change.to
    ? cameras.find(v => v.id === change.from && v.hlsUrl !== focus.hlsUrl) : undefined;
  const visible = previous && !change?.ready ? previous : focus;
  const lead = visible?.hlsUrl ?? active?.hlsUrl;
  // Привязываемся к выбранному потоку, чтобы поворот устройства или обновление
  // списка каналов не сбросили зрителя в начало и не включили другой звук.
  const pages = cameraPages(cameras, !desktop, v => v.hlsUrl);
  const page = Math.max(0, pages.findIndex(group => group.includes(active)));
  const current = pages[page];
  const zoom = useCameraZoom(mini ? undefined : visible?.id);
  // Не оставляем второй декодер при потере канала, ошибке загрузки или
  // отмене CSS-анимации. Обычный переход завершается по animationend.
  const switching = !!previous;
  const requested = focus?.number;
  useEffect(() => {
    if (!change) return;
    if (!switching) return setChange(undefined);
    const timer = window.setTimeout(() => {
      if (!change.ready) {
        setCamera(change.from);
        setUnavailable(requested);
      }
      setChange(undefined);
    }, change.ready ? 300 : 6000);
    return () => window.clearTimeout(timer);
  }, [change, switching, requested]);
  useEffect(() => {
    if (unavailable == null) return;
    const timer = window.setTimeout(() => setUnavailable(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [unavailable]);
  function incomingReady() {
    if (!change || change.ready || !focus) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setAudioUrl(focus.hlsUrl);
    setChange(reduce ? undefined : { ...change, ready: true });
  }
  const [stills, setStills] = useState<Map<string, ReactNode>>();
  useEffect(() => {
    if (!focus?.id && !zoom.moving) setStills(undefined);
  }, [focus?.id, zoom.moving]);
  const resetFocus = useCallback(() => {
    zoom.finish();
    setChange(undefined);
    setUnavailable(undefined);
    setCamera(undefined);
  }, [zoom.finish]);
  // Пока камера приближается, соседние потоки ещё видны. Сохраняем их до конца движения.
  const single = mini || (focus && !zoom.moving);
  const pan = zoom.from && focus && current.some(v => v.id === zoom.from && v.hlsUrl === focus.hlsUrl);
  let displayed = current;
  if (previous && focus) displayed = [previous, focus];
  else if (single && active) displayed = [active];
  else if (pan) displayed = current.filter(v => v.hlsUrl === focus.hlsUrl);
  const sources = groupSources(displayed, v => v.hlsUrl);
  const urls = Array.from(sources.keys());
  const screen = usePlayerScreen(!desktop && !mini && !!lead);
  const { playback, controlsFor } = useMultiviewPlayback(urls, lead, screen.full, !desktop, switching);
  useEffect(() => {
    if (lostAudio || mini === 'bouts') playback.setVolume(0);
    if (lostAudio || (!audioUrl && lead)) setAudioUrl(lead);
  }, [lostAudio, mini, lead, audioUrl, playback.setVolume]);
  useEffect(() => {
    if (camera && !focus) setCamera(undefined);
  }, [camera, focus]);

  function select(next?: T) {
    if (next?.id === focus?.id) return;
    setUnavailable(undefined);
    // У независимых эфиров новый HLS сначала подключается за видимым видео.
    // При быстрых кликах сохраняем последнюю камеру с настоящим кадром.
    const separate = visible && next?.hlsUrl && visible.hlsUrl !== next.hlsUrl
      && (!zoom.moving || !sources.has(next.hlsUrl));
    const playing = separate && controlsFor(visible.hlsUrl).playerRef.current?.getVideoElement();
    const pending = playing && playing.readyState >= 2;
    setChange(pending ? { from: visible.id, to: next.id, ready: false } : undefined);
    const moving = !separate && current.length > 1 ? zoom.prepare(next?.id) : zoom.finish();
    if (moving && !focus && next && sources.size > 1) {
      // Зритель может сменить камеру и вернуться в сетку уже из другой плитки.
      const frames = new Map<string, ReactNode>();
      sources.forEach((group, url) => {
        const video = controlsFor(url).playerRef.current?.getVideoElement();
        frames.set(url, stillFrame(video, group.length === 1 ? group[0].quad : null));
      });
      setStills(frames);
    }
    setCamera(next?.id);
    if (next?.hlsUrl && !pending) setAudioUrl(next.hlsUrl);
  }
  function showPage(index: number) {
    const first = pages[index]?.[0];
    if (!first) return;
    if (index === page) return select();
    resetFocus();
    setAudioUrl(first.hlsUrl);
  }

  return {
    active, focus, lead, desktop, mini, screen, playback, controlsFor, cameras, sources, zoom,
    previous, incomingReady, entering: change?.ready, finishChange: () => setChange(undefined), unavailable,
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
  const count = view.previous ? 1 : sources.size;
  const layout = computeCanvasLayout(count, { isMobile: !desktop, preset });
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
      <div ref={view.zoom.grid} className={styles.grid} data-count={count} data-preset={count > 1 ? preset : undefined}
        style={{ '--grid-aspect': layout.aspect } as CSSProperties}>
        {Array.from(sources, ([url, group], i) => {
          const first = group[0];
          const split = group.length > 1;
          const mode = split ? 'multicam' : first.quad ? venueViewMode(first.quad) : 'single';
          const label = group.map(name).join(', ');
          const sound = url === view.lead && !view.muted ? playback.volume : 0;
          const binding = view.controlsFor(url);
          const outgoing = view.previous === first;
          const incoming = !!view.previous && !outgoing;
          return <section key={url} aria-label={label} className={styles.video}
            aria-hidden={outgoing || undefined}
            data-camera-id={outgoing ? first.id : undefined}
            data-switch={incoming ? view.entering ? 'enter' : 'waiting' : undefined}
            data-reverse={view.previous && first.number < view.previous.number || undefined}
            onAnimationEnd={event => {
              if (incoming && view.entering && event.target === event.currentTarget) view.finishChange();
            }}
            style={tileStyle(layout.tiles[view.previous ? 0 : i], layout.aspect)}>
            <VenueVideo {...binding} src={url} viewMode={mode}
              onReady={incoming && !view.entering ? view.incomingReady : undefined}
              pending={view.stills?.get(url)}
              active volume={sound} onMutedFallback={() => { if (sound) playback.setVolume(0); }}
              fallback={<p className={styles.waiting}>{waiting}</p>} />
            {miniLink}
            <TimingFrame player={binding.playerRef} split={split}>
              {group.map(item => <TimingRegion key={item.id} quad={split ? item.quad : undefined}>
                {!mini && !outgoing && <button type="button" data-camera-id={item.id}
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
      {view.previous && !view.entering && focus && <span className={styles.connecting} role="status">
        Подключаем камеру {focus.number}…
      </span>}
      {view.unavailable != null && <span className={styles.connecting} role="status">
        Камера {view.unavailable} недоступна
      </span>}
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
