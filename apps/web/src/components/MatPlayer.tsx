'use client';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import Hls from 'hls.js';
import { QUAD } from '@/lib/bout-media';
import type { PlayerViewMode } from './ViewSwitcher';
import type { FrameTime } from '@/lib/timing';

interface PropsBase {
  viewMode: PlayerViewMode;
  cover?: boolean;
  volume?: number;
  isArchive?: boolean;
  /** Страница записи предлагает повтор вручную после краткого сетевого сбоя. */
  manualRetry?: boolean;
  paused?: boolean;
  dvr?: boolean;
  /** Верхняя ступень ABR в текущей раскладке мультивью. */
  maxAutoHeight?: number;
  gridTile?: boolean;
  onFirstFrame?: () => void;
  onEnded?: () => void;
  onPlaybackError?: () => void;
  onMutedFallback?: () => void;
  onTimeUpdate?: (current: number, duration: number, isLive: boolean, seekableStart: number) => void;
  onBuffering?: (isBuffering: boolean) => void;
  onQualityChange?: (levelIndex: number) => void;
  /** Буфер опустел — зритель увидел рывок. Для метрик ёмкости. */
  onStall?: () => void;
  /** Фрагмент догрузился за столько миллисекунд. Для метрик ёмкости. */
  onFragLoad?: (ms: number) => void;
  /** Признак жизни от нативного плеера, который про фрагменты не сообщает. */
  onAlive?: () => void;
  /**
   * Сменилась ступень лесенки: имя каталога (`hd`, `p720`…) из адреса уровня.
   * Именно каталог, а не подпись из плейлиста: по нему считается вес зрителя.
   */
  onRendition?: (rendition: string | null) => void;
}

interface PropsLegacy extends PropsBase {
  mode?: 'composite';
  streamUrl: string;
  streamUrls?: undefined;
}

interface PropsComposite extends PropsBase {
  mode: 'composite';
  streamUrls: string[];
  streamUrl?: undefined;
}

type Props = PropsLegacy | PropsComposite;

export interface MatPlayerHandle {
  seekTo: (time: number) => void;
  seekToLive: () => void;
  pause: () => void;
  play: () => void;
  getVideoElement: () => HTMLVideoElement | null;
  getFrameTime: () => FrameTime | null;
  getQualityLevels: () => { index: number; height: number; name: string }[];
  setQualityLevel: (index: number) => void;
  getCurrentQuality: () => number;
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  sx: number, sy: number, sw: number, sh: number,
  dwBase: number, dhBase: number, cover: boolean,
) {
  const ar = sw / sh;
  const car = dwBase / dhBase;
  // Обрезаем внутри уже выбранной четверти, чтобы не захватить соседний ковёр.
  if (cover) {
    const width = Math.min(sw, sh * car);
    const height = Math.min(sh, sw / car);
    ctx.drawImage(video, sx + (sw - width) / 2, sy + (sh - height) / 2, width, height, 0, 0, dwBase, dhBase);
    return;
  }
  let dx = 0, dy = 0, dw = dwBase, dh = dhBase;
  if (Math.abs(car - ar) > 0.01) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, dwBase, dhBase);
    if (car > ar) { dw = Math.round(dhBase * ar); dx = Math.round((dwBase - dw) / 2); }
    else           { dh = Math.round(dwBase / ar); dy = Math.round((dhBase - dh) / 2); }
  }
  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

/** Stable signature of a string array (order matters). */
/**
 * Каталог ступени из адреса её плейлиста: `…/live/hls/p720/index.m3u8` → `p720`.
 *
 * Берём именно каталог, а не подпись уровня из master.m3u8: подпись —
 * человеческая («Оригинал», «720p») и может измениться, а каталог создаёт
 * `on-ready.sh`, и по нему же считает вес зрителя серверная часть.
 */
function renditionOf(levelUrl: string | undefined): string | null {
  if (!levelUrl) return null;
  const path = levelUrl.split('?')[0];
  const parts = path.split('/');
  // Предпоследний сегмент — каталог, последний — сам index.m3u8.
  return parts.length >= 2 ? parts[parts.length - 2] || null : null;
}

/**
 * Ступень лесенки по высоте кадра — единственный способ узнать качество у
 * нативного плеера Safari, который списка уровней не отдаёт. Границы взяты с
 * запасом вниз: важно не перепутать соседние ступени, а точную высоту
 * кодировщик может слегка менять.
 */
function renditionByHeight(height: number): string | null {
  if (!height) return null;
  if (height >= 900) return 'hd';
  if (height >= 620) return 'p720';
  if (height >= 380) return 'p480';
  return 'p240';
}

/**
 * Телеметрия для нативного HLS. Возвращает функцию отписки.
 *
 * `timeupdate` срабатывает несколько раз в секунду при воспроизведении и
 * молчит на паузе — ровно то определение «зритель ест канал», которое нам и
 * нужно. `waiting` означает опустевший буфер, то есть видимый рывок.
 */
function attachNativeTelemetry(
  video: HTMLVideoElement,
  handlers: {
    onAlive?: () => void;
    onStall?: () => void;
    onRendition?: (rendition: string | null) => void;
  },
): () => void {
  let lastRendition: string | null = null;

  const onTime = () => {
    handlers.onAlive?.();
    const next = renditionByHeight(video.videoHeight);
    if (next !== lastRendition) {
      lastRendition = next;
      handlers.onRendition?.(next);
    }
  };
  const onWaiting = () => handlers.onStall?.();

  video.addEventListener('timeupdate', onTime);
  video.addEventListener('waiting', onWaiting);

  return () => {
    video.removeEventListener('timeupdate', onTime);
    video.removeEventListener('waiting', onWaiting);
  };
}

function setMultiviewQuality(hls: Hls, height: number, starting: boolean) {
  // На сетке из 16 окон десятиминутный буфер каждого потока быстро
  // исчерпает память. При перемотке старые сегменты доступны по плейлисту.
  hls.config.backBufferLength = height <= 480 ? 30 : 600;
  if (hls.levels.length < 2) return;
  // hls.js упорядочивает варианты по битрейту. Если меньшей ступени
  // у источника нет, оставляем самый лёгкий вариант.
  let level = 0;
  hls.levels.forEach((item, index) => {
    if (item.height > 0 && item.height <= height) level = index;
  });
  if (!starting && height > 480 && hls.autoLevelCapping >= 0 && level > hls.autoLevelCapping) {
    // В сетке канал делил соединение с другими камерами. Сеттер сбрасывает
    // накопленную оценку скорости, дальше ABR измеряет её на одной камере.
    hls.bandwidthEstimate = hls.abrEwmaDefaultEstimate;
  }
  hls.autoLevelCapping = level;
  if (starting) {
    hls.startLevel = level;
  } else {
    // Уходим из ручного выбора в авто без пересоздания video и потери позиции.
    hls.nextAutoLevel = level;
    hls.nextLevel = -1;
  }
}

function arrSig(arr: string[]): string {
  return arr.join('');
}

const MatPlayer = forwardRef<MatPlayerHandle, Props>((props, ref) => {
  const {
    viewMode,
    volume = 1,
    isArchive = false,
    paused,
    onFirstFrame,
    onPlaybackError,
    onMutedFallback,
    onTimeUpdate,
    onBuffering,
    onQualityChange,
    onStall,
    onFragLoad,
    onAlive,
    onRendition,
  } = props;

  // Resolve the array of source URLs in a uniform way.
  const rawUrls: string[] = (() => {
    if (props.mode === 'composite' && props.streamUrls) return props.streamUrls;
    if ('streamUrl' in props && props.streamUrl) return [props.streamUrl];
    return [];
  })();
  const streamUrlsSig = arrSig(rawUrls);
  const streamUrls = useMemo<string[]>(() => rawUrls, [streamUrlsSig]); // eslint-disable-line react-hooks/exhaustive-deps

  const primaryVideoRef = useRef<HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }>(null);
  const primaryHlsRef   = useRef<Hls | null>(null);
  const maxAutoHeight = useRef(props.maxAutoHeight);
  maxAutoHeight.current = props.maxAutoHeight;
  const pausedLoader = useRef<Hls | null>(null);
  const waitingForTrack = useRef(false);
  const canvasRef = useMatCanvas({
    getVideo: getActiveVideo, viewMode, cover: props.cover, paused: paused && !props.dvr,
    onFirstFrame, source: streamUrls[0],
  });

  const pausedRef = useRef(paused);
  const onMutedFallbackRef = useRef(onMutedFallback);
  const onQualityChangeRef = useRef(onQualityChange);
  const onTimeUpdateRef = useRef(onTimeUpdate);

  pausedRef.current = paused;
  onMutedFallbackRef.current = onMutedFallback;
  onQualityChangeRef.current = onQualityChange;
  onTimeUpdateRef.current = onTimeUpdate;

  const playWhenActive = useCallback(() => {
    const video = primaryVideoRef.current;
    if (!video || pausedRef.current || pausedLoader.current || (waitingForTrack.current && video.muted)) return;
    video.play().catch((error: DOMException) => {
      if (video !== primaryVideoRef.current || pausedRef.current || pausedLoader.current
        || (pausedRef.current !== undefined && error.name !== 'NotAllowedError')) return;
      video.muted = true;
      onMutedFallbackRef.current?.();
      video.play().catch(() => {});
    });
  }, []);

  function getActiveVideo(): HTMLVideoElement | null {
    return primaryVideoRef.current;
  }

  useImperativeHandle(ref, () => ({
    seekTo(time: number) {
      const video = primaryVideoRef.current;
      if (!video) return;
      video.currentTime = time;
      // WebKit может прислать endstreaming на паузе. Без возобновления
      // загрузки переход за границу буфера ждёт нажатия «Продолжить».
      const hls = primaryHlsRef.current;
      if (isArchive && hls?.bufferingEnabled === false) hls.resumeBuffering();
    },
    seekToLive() {
      const video = primaryVideoRef.current;
      if (!video) return;
      // На архивном плеере «прыжок к эфиру» — no-op (как и во внутренней версии).
      if (isArchive) return;
      // Ищем живой край надёжно: liveSyncPosition часто null (например сразу
      // после BUFFER_STALLED, пока hls.js не пересчитал позицию). Тогда берём
      // конец доступного диапазона seekable, иначе конец buffered, иначе duration.
      let target = primaryHlsRef.current?.liveSyncPosition ?? null;
      if (target == null || !Number.isFinite(target)) {
        const seekable = video.seekable;
        if (seekable.length > 0) {
          target = seekable.end(seekable.length - 1);
        } else {
          const buffered = video.buffered;
          if (buffered.length > 0) {
            target = buffered.end(buffered.length - 1);
          }
        }
      }
      if (target == null || !Number.isFinite(target)) {
        target = video.duration;
      }
      // Прыгаем только на конечную цель, иначе currentTime = NaN сломает плеер.
      if (Number.isFinite(target)) {
        video.currentTime = target;
      }
    },
    pause() {
      const video = primaryVideoRef.current;
      video?.pause();
      const hls = primaryHlsRef.current;
      // hls.js продолжает сдвигать currentTime за пределом liveMaxLatencyDuration
      // даже на паузе. Удерживаем вместе последний кадр и привязанный к нему счёт.
      if (!props.dvr && !isArchive && hls && video && video.readyState >= 2 && !pausedLoader.current) {
        pausedLoader.current = hls;
        hls.stopLoad();
      }
    },
    play() {
      const video = primaryVideoRef.current;
      const hls = pausedLoader.current;
      pausedLoader.current = null;
      if (hls && video) hls.startLoad(video.currentTime, true);
      video?.play().catch(() => {});
    },
    getVideoElement() {
      return getActiveVideo();
    },
    getFrameTime() {
      const video = getActiveVideo();
      if (isArchive || !video || video.readyState < 2 || video.seeking) return null;
      const hls = primaryHlsRef.current;
      const program = hls?.playingDate?.getTime();
      // После перехода к эфиру hls.latency до следующего timeupdate может
      // относиться к старому кадру. Сверяем границу плейлиста и кадр одновременно.
      const details = hls?.latestLevelDetails;
      const ranges = video.seekable;
      const edge = details?.edge ?? (ranges?.length ? ranges.end(ranges.length - 1) : undefined);
      const media = video.currentTime;
      const latency = edge == null ? hls?.latency : edge + (details?.age ?? 0) - media;
      return {
        mediaMs: media * 1000,
        programMs: Number.isFinite(program) ? program : undefined,
        liveEdgeMs: edge != null && Number.isFinite(edge) ? edge * 1000 : undefined,
        latencyMs: latency && Number.isFinite(latency) && latency > 0 ? latency * 1000 : undefined,
      };
    },
    getQualityLevels() {
      const hls = primaryHlsRef.current;
      if (!hls) return [];
      return hls.levels.map((level, index) => {
        let name: string;
        if ((level as any).name) {
          name = (level as any).name;
        } else if (level.height > 0) {
          name = `${level.height}p`;
        } else if (level.bitrate > 0) {
          const mbps = level.bitrate / 1_000_000;
          name = mbps >= 1 ? `${mbps.toFixed(1)} Mbps` : `${Math.round(level.bitrate / 1000)} kbps`;
        } else {
          name = `Поток ${index + 1}`;
        }
        return { index, height: level.height, name };
      });
    },
    setQualityLevel(index: number) {
      const hls = primaryHlsRef.current;
      if (hls) hls.currentLevel = index;
    },
    getCurrentQuality() {
      const hls = primaryHlsRef.current;
      return hls ? hls.currentLevel : -1;
    },
  }), [isArchive, props.dvr]);

  // ─── Composite media setup ────────────────────────────────────────────
  useEffect(() => {
    const video = primaryVideoRef.current;
    if (!video) return;
    const compositeUrl = streamUrls[0];
    if (!compositeUrl) return;

    let hls: Hls | null = null;
    let nativeCleanup: (() => void) | null = null;

    const cardBuffer = pausedRef.current !== undefined && !props.dvr
      ? { maxBufferLength: 4, maxMaxBufferLength: 8, backBufferLength: 4 } : {};
    if (isArchive) {
      if (Hls.isSupported()) {
        // Шесть автоматических повторов hls.js при отказе CDN откладывают
        // появление кнопки примерно на полминуты. Оставляем один повтор.
        const retry = { maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: 1000 };
        hls = new Hls(props.manualRetry ? {
          ...cardBuffer,
          fragLoadPolicy: { default: {
            ...Hls.DefaultConfig.fragLoadPolicy.default, errorRetry: retry, timeoutRetry: retry,
          } },
        } : cardBuffer);
        primaryHlsRef.current = hls;
        hls.loadSource(compositeUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, playWhenActive);
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) onPlaybackError?.();
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
          onQualityChangeRef.current?.(data.level);
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = compositeUrl;
        playWhenActive();
      }
    } else if (Hls.isSupported()) {
      hls = new Hls({
        // Сначала разбираем мастер-плейлист, чтобы 16 камер не начали с HD.
        autoStartLoad: maxAutoHeight.current == null,
        liveDurationInfinity: true,
        lowLatencyMode: false,
        liveSyncDuration: 20,
        // В режиме перемотки остаёмся на выбранном кадре, пока он есть в окне HLS.
        // Остальные плееры автоматически догоняют эфир при большом отставании.
        liveMaxLatencyDuration: props.dvr ? Infinity : 40,
        // Плавный догон ускорением до 1.5x вместо резкого прыжка, когда отставание умеренное.
        maxLiveSyncPlaybackRate: props.dvr ? 1 : 1.5,
        maxBufferLength: 45,
        maxMaxBufferLength: 60,
        // Перепрыгивать дыры до 1c (пропущенные/битые сегменты), а не вставать на них.
        maxBufferHole: 1,
        backBufferLength: 600,
        startLevel: -1,
        ...cardBuffer,
      });
      primaryHlsRef.current = hls;
      hls.loadSource(compositeUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (hls && maxAutoHeight.current != null) {
          setMultiviewQuality(hls, maxAutoHeight.current, true);
          if (!pausedLoader.current) hls.startLoad();
        }
        playWhenActive();
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        onQualityChangeRef.current?.(data.level);
        onRendition?.(renditionOf(hls?.levels?.[data.level]?.url?.[0]));
      });
      hls.on(Hls.Events.FRAG_BUFFERED, (_event, data) => {
        const ms = data.frag.stats.loading.end - data.frag.stats.loading.start;
        if (Number.isFinite(ms) && ms >= 0) onFragLoad?.(Math.round(ms));
      });
      // Прыжок к живому краю: спасает от вечного стоп-кадра, когда буфер опустел
      // и нужный сегмент уже стёрт с сервера (плеер иначе ждёт его бесконечно).
      const seekToLive = () => {
        if (isArchive) return;
        // Основной ориентир — liveSyncPosition от hls.js.
        let pos = hls?.liveSyncPosition ?? null;
        // Фолбэк: hls.js часто отдаёт null (например сразу после BUFFER_STALLED,
        // пока не пересчитал позицию). В этом случае живой край — это конец
        // доступного диапазона seekable, а если его нет — конец buffered.
        if (pos == null || !Number.isFinite(pos)) {
          const seekable = video.seekable;
          if (seekable.length > 0) {
            pos = seekable.end(seekable.length - 1);
          } else {
            const buffered = video.buffered;
            if (buffered.length > 0) {
              pos = buffered.end(buffered.length - 1);
            }
          }
        }
        // Прыгаем только если цель конечна и заметно опережает текущую позицию.
        if (pos != null && Number.isFinite(pos) && pos - video.currentTime > 1) {
          video.currentTime = pos;
          if (!pausedRef.current) video.play().catch(() => {});
        }
      };

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (pausedLoader.current) return;
        // Застревание буфера у hls.js — НЕ фатально, но на живом стриме требует
        // прыжка к эфиру, иначе плеер молча стоит на месте.
        if (!isArchive && data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
          if (props.dvr && (video.seeking || video.paused)) return;
          onStall?.();
          seekToLive();
          return;
        }
        if (!data.fatal) return;
        if (onPlaybackError) {
          onPlaybackError();
          return;
        }
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            hls!.startLoad();
            seekToLive();
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            hls!.recoverMediaError();
            break;
          default:
            hls!.destroy();
            primaryHlsRef.current = null;
            break;
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = compositeUrl;
      playWhenActive();

      // Телеметрия для нативного HLS (весь iOS). Событий загрузки фрагментов и
      // списка уровней Safari не даёт, поэтому берём то, что есть: движение
      // времени как признак жизни, `waiting` как подвисание и высоту кадра как
      // ступень лесенки — при переключении качества Safari меняет videoHeight.
      // Без этого зрители с iPhone потребляли бы канал, не попадая в счётчик,
      // и потолок занижался бы тем сильнее, чем мобильнее зал.
      nativeCleanup = attachNativeTelemetry(video, {
        onAlive,
        onStall,
        onRendition,
      });
    }
    // В WebKit даже беззвучная плитка запускает аудиодекодер. Остановка
    // сразу 15 таких дорожек при приближении задерживает и выбранное видео.
    // У новой камеры вне сетки дорожка должна быть готова сразу. Её повторное
    // включение после перемотки на паузе сбрасывает кадр в WebKit.
    const tracks = video.audioTracks;
    const prepareTrack = () => {
      waitingForTrack.current = false;
      if (video.muted && !pausedRef.current && tracks?.length === 1) tracks[0].enabled = false;
      if (video.paused) playWhenActive();
    };
    if (hls && props.gridTile && tracks) {
      waitingForTrack.current = true;
      video.addEventListener('loadeddata', prepareTrack, { once: true });
    }
    return () => {
      if (waitingForTrack.current) video.removeEventListener('loadeddata', prepareTrack);
      waitingForTrack.current = false;
      nativeCleanup?.();
      pausedLoader.current = null;
      // При одновременном отключении плиток WebKit может задержать отрисовку
      // выбранной камеры, если остальные видео ещё играют при сбросе src.
      if (maxAutoHeight.current != null && !video.paused) video.pause();
      hls?.destroy();
      primaryHlsRef.current = null;
      if (!hls && pausedRef.current !== undefined) {
        video.removeAttribute('src');
        video.load();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrls[0], isArchive, props.dvr, props.manualRetry]);

  useEffect(() => {
    const hls = primaryHlsRef.current;
    if (props.maxAutoHeight != null && hls?.levels.length) {
      setMultiviewQuality(hls, props.maxAutoHeight, false);
    }
  }, [props.maxAutoHeight]);

  // ─── Time-update wiring ───────────────────────────────────────────────
  const trackTime = !!onTimeUpdate;
  useEffect(() => {
    if (!trackTime) return;
    const video = getActiveVideo();
    if (!video) return;

    const handler = () => {
      const hls = primaryHlsRef.current;
      // У нативного HLS в Safari duration бесконечна, а окно перемотки
      // двигается вместе с эфиром. Обе границы читаем из одного снимка.
      const ranges = video.seekable;
      const start = !isArchive && ranges?.length ? ranges.start(0) : 0;
      const edge = ranges?.length ? ranges.end(ranges.length - 1) : video.duration;
      const end = isArchive ? video.duration : hls?.liveSyncPosition ?? edge;
      onTimeUpdateRef.current?.(video.currentTime, Number.isFinite(end) ? end : start, !isArchive, start);
    };

    video.addEventListener('timeupdate', handler);
    if (props.dvr) video.addEventListener('loadeddata', handler);
    // На паузе видео не шлёт timeupdate, но окно перемотки продолжает двигаться.
    const timer = props.dvr && paused ? setInterval(handler, 1000) : undefined;
    return () => {
      clearInterval(timer);
      video.removeEventListener('timeupdate', handler);
      video.removeEventListener('loadeddata', handler);
    };
  }, [trackTime, isArchive, streamUrls.length, props.dvr, paused]);

  // ─── Volume routing ───────────────────────────────────────────────────
  useEffect(() => {
    const video = primaryVideoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = volume === 0;
    if (volume && maxAutoHeight.current != null && primaryHlsRef.current && video.audioTracks?.length === 1) {
      video.audioTracks[0].enabled = true;
    }
  }, [volume]);

  useEffect(() => {
    const video = primaryVideoRef.current;
    if (!video || paused === undefined) return;
    if (paused) {
      video.pause();
      return;
    }
    playWhenActive();
  }, [paused, playWhenActive]);

  // ─── Buffering callbacks ──────────────────────────────────────────────
  useEffect(() => {
    if (!onBuffering) return;
    const video = primaryVideoRef.current;
    if (!video) return;
    const onWaiting = () => onBuffering(true);
    const onPlaying = () => onBuffering(false);
    const onCanPlay = () => onBuffering(false);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('canplay', onCanPlay);
    return () => {
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('canplay', onCanPlay);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onBuffering, streamUrls.length]);

  return (
    <div className="relative w-full h-full bg-black">
      <video
        ref={primaryVideoRef}
        crossOrigin={!isArchive && streamUrls[0]?.startsWith('https://') ? 'anonymous' : undefined}
        autoPlay={paused === undefined}
        preload={paused === undefined ? undefined : 'auto'}
        onError={onPlaybackError}
        onEnded={props.onEnded}
        playsInline
        style={{
          position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none',
          opacity: viewMode === 'single' ? 1 : 0, objectFit: props.cover ? 'cover' : 'contain',
        }}
      />
      {viewMode !== 'single' && <canvas
        ref={canvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />}
    </div>
  );
});

function useMatCanvas(options: Pick<PropsBase, 'viewMode' | 'cover' | 'paused' | 'onFirstFrame'> & {
  getVideo: () => HTMLVideoElement | null;
  source?: string;
}) {
  const { paused, source, cover } = options;
  const direct = options.viewMode === 'single';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useRef<{ width: number; height: number }>();
  const latest = useRef(options);
  latest.current = options;

  // ─── Canvas DPR sync ─────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ro = new ResizeObserver(() => {
      size.current = { width: Math.round(canvas.offsetWidth * dpr), height: Math.round(canvas.offsetHeight * dpr) };
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [direct]);

  // ─── Draw loop ───────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if ((!canvas && !direct) || paused) return;
    let animId: number;
    let hasDrawnFrame = false;
    let held: { time: number; width: number; height: number; mode: PlayerViewMode } | undefined;

    const draw = () => {
      const video = latest.current.getVideo();
      const ready = video && video.readyState >= 2 && video.videoWidth;
      // Для отдельного потока достаточно дождаться первого кадра. Копирование
      // видео на холст в WebKit блокируется при отключении соседних камер.
      if (direct && ready && !video.seeking) {
        latest.current.onFirstFrame?.();
        return;
      }
      animId = requestAnimationFrame(draw);
      if (!ready || !canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const { width: cw, height: ch } = size.current ?? canvas;
      if (cw === 0 || ch === 0) return;
      const mv = latest.current.viewMode;
      const vw = video.videoWidth;
      const vh = video.videoHeight;

      // На паузе перерисовываем только после перемотки, смены камеры или поворота экрана.
      if (video.paused) {
        if (video.seeking) return;
        if (held && held.time === video.currentTime && held.width === cw && held.height === ch && held.mode === mv) {
          return;
        }
        held = { time: video.currentTime, width: cw, height: ch, mode: mv };
      } else held = undefined;

      // Изменение размера очищает холст. Делаем это только вместе с отрисовкой
      // кадра, чтобы при увеличении камеры не мелькал чёрный фон.
      if (canvas.width !== cw) canvas.width = cw;
      if (canvas.height !== ch) canvas.height = ch;
      if (mv === 'cam1' || mv === 'cam2' || mv === 'cam3' || mv === 'cam4') {
        const [qx, qy] = QUAD[mv];
        drawFrame(ctx, video, qx * vw / 2, qy * vh / 2, vw / 2, vh / 2, cw, ch, !!cover);
      } else {
        drawFrame(ctx, video, 0, 0, vw, vh, cw, ch, !!cover);
      }
      if (!hasDrawnFrame) {
        hasDrawnFrame = true;
        latest.current.onFirstFrame?.();
      }
    };

    animId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animId);
  }, [source, paused, cover, direct]);

  return canvasRef;
}

MatPlayer.displayName = 'MatPlayer';
export default MatPlayer;
export type { Props as MatPlayerProps };
