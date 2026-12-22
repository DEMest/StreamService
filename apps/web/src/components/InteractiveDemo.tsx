'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import Hls from 'hls.js';
import { CornersOut, GridFour, VideoCamera, CircleNotch } from '@phosphor-icons/react';

type CamId = 'cam1' | 'cam2' | 'cam3' | 'cam4';
type ViewMode = 'multicam' | CamId;

const CAMERAS: { id: CamId; label: string; shortLabel: string; col: number; row: number }[] = [
  { id: 'cam1', label: 'Камера 1', shortLabel: '1', col: 0, row: 0 },
  { id: 'cam2', label: 'Камера 2', shortLabel: '2', col: 1, row: 0 },
  { id: 'cam3', label: 'Камера 3', shortLabel: '3', col: 0, row: 1 },
  { id: 'cam4', label: 'Камера 4', shortLabel: '4', col: 1, row: 1 },
];

/*
 * Демо-ролик лежит в объектном хранилище, а не в git и не в apps/web/public —
 * иначе он попадает в образ и раздувает репозиторий.
 * Прод: публичный бакет MinIO за edge-nginx (location /static/, см.
 * infra/deploy/nginx-streamservice.conf) — стабильный URL с immutable-кэшем.
 *
 * Ссылка ведёт на HLS-плейлист (`…/master.m3u8`), собранный скриптом
 * `infra/scripts/build-demo-hls.sh`: ролик приезжает сегментами по 2 с, а ABR
 * сам выбирает ступень под экран и канал. Раньше здесь лежал один
 * прогрессивный MP4 — 3840×2180, H.264 Level 5.1, 16 с и 97 МБ (~50 Мбит/с).
 * Такой файл мобильные не вывозили: iOS качал его почти целиком до первого
 * кадра, а Android не показывал вовсе — 4K H.264 мимо аппаратного декодера
 * большинства телефонов. Одной сегментации мало, поэтому лестница обрезана
 * сверху 2560 px: любая её ступень декодируется железом.
 *
 * Прямая ссылка на .mp4 продолжает работать — ветка выбирается по расширению
 * (IS_HLS ниже). Благодаря этому порядок «залить HLS» / «поменять переменную»
 * не важен, и выкатка кода не обязана совпасть по времени с заливкой файлов.
 *
 * NEXT_PUBLIC_* инлайнится на build-time, поэтому после смены значения нужен
 * `docker compose build web`, а не просто restart.
 *
 * Переменная не задана — это НЕ поломка лендинга: блок рендерится статичной
 * заглушкой (см. hasVideo ниже), интерактив с квадрантами продолжает работать.
 */
const DEMO_VIDEO_URL = process.env.NEXT_PUBLIC_DEMO_VIDEO_URL ?? '';
const IS_HLS = /\.m3u8(\?|#|$)/i.test(DEMO_VIDEO_URL);

/*
 * Сколько раз пытаемся пережить фатальную сетевую ошибку, прежде чем сдаться.
 * Без предела hls.js крутил бы startLoad() по кругу, а зритель — вечный
 * спиннер вместо заглушки: демо не настолько важно, чтобы бороться за него
 * бесконечно.
 */
const MAX_NETWORK_RETRIES = 3;

/*
 * translate 51% (вместо 50%) сдвигает центральную границу видео
 * на ~5px за край контейнера, скрывая стык между камерами.
 * scale(2.04) компенсирует лишний сдвиг, чтобы внешние края
 * тоже не выглядывали.
 */
function getTransform(mode: ViewMode): string {
  if (mode === 'multicam') return 'translate(0%, 0%) scale(1)';
  const cam = CAMERAS.find(c => c.id === mode)!;
  const tx = (1 - 2 * cam.col) * 51;
  const ty = (1 - 2 * cam.row) * 51;
  return `translate(${tx}%, ${ty}%) scale(2.04)`;
}

export function InteractiveDemo() {
  const hasVideo = DEMO_VIDEO_URL !== '';
  const [mode, setMode] = useState<ViewMode>('multicam');
  const [hasInteracted, setHasInteracted] = useState(false);
  // Без URL спиннер не показываем вовсе — иначе он крутился бы вечно.
  const [videoReady, setVideoReady] = useState(!hasVideo);
  const [placeholder, setPlaceholder] = useState(!hasVideo);
  /*
   * Грузим не на маунте, а когда блок доехал до экрана. На мобильном hero-
   * текст занимает первый экран целиком, демо уходит под сгиб — и его трафик
   * тратился бы ещё до того, как зритель вообще о нём узнал.
   */
  const [inView, setInView] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleCanPlay = useCallback(() => {
    setPlaceholder(false);
    setVideoReady(true);
  }, []);
  // При ошибке загрузки переключать камеры можно на статичной сетке.
  const handleVideoError = useCallback(() => {
    setPlaceholder(true);
    setVideoReady(true);
  }, []);

  useEffect(() => {
    if (!hasVideo) return;
    const el = containerRef.current;
    // Нет IntersectionObserver (очень старые браузеры) — грузим сразу,
    // это хуже по трафику, но лучше, чем пустой блок навсегда.
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setInView(true);
        io.disconnect();
      },
      // Запас в пол-экрана: к моменту, когда блок реально видно, первый
      // сегмент уже в пути и спиннер почти не успевает мелькнуть.
      { rootMargin: '50% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasVideo]);

  useEffect(() => {
    if (!hasVideo || !inView) return;
    const video = videoRef.current;
    if (!video) return;

    // muted+playsInline стоят на теге, поэтому автоплей разрешён везде;
    // отказ (политика браузера, вкладка в фоне) демо не ломает — остаётся
    // первый кадр, и обработчик молча гасит промис.
    const play = () => video.play().catch(() => {});
    const giveUp = handleVideoError;

    if (!IS_HLS) {
      video.src = DEMO_VIDEO_URL;
      play();
      return;
    }

    /*
     * Нативный HLS (Safari, весь iOS) — вперёд hls.js: iOS играет плейлист
     * сам, а лишний слой поверх MSE стоит памяти и батареи на устройстве,
     * которому и так тяжелее всех. Где нативного HLS нет (Android Chrome,
     * десктопные Chrome/Firefox) — работает hls.js.
     */
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = DEMO_VIDEO_URL;
      play();
      return;
    }

    if (!Hls.isSupported()) {
      giveUp();
      return;
    }

    const hls = new Hls({
      // Ролик короткий (~16 с) — буферим целиком и больше к сети не ходим.
      maxBufferLength: 30,
      backBufferLength: 30,
      /*
       * Потолок ступени по размеру плеера (с учётом dpr). Без него ABR на
       * быстром Wi-Fi выбрал бы верхнюю ступень, и телефон снова упёрся бы в
       * декодер — ровно та беда, из-за которой демо не работало на Android.
       */
      capLevelToPlayerSize: true,
    });
    let networkRetries = 0;

    hls.loadSource(DEMO_VIDEO_URL);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, play);
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      switch (data.type) {
        case Hls.ErrorTypes.NETWORK_ERROR:
          if (networkRetries >= MAX_NETWORK_RETRIES) {
            hls.destroy();
            giveUp();
            break;
          }
          networkRetries += 1;
          hls.startLoad();
          break;
        case Hls.ErrorTypes.MEDIA_ERROR:
          hls.recoverMediaError();
          break;
        default:
          hls.destroy();
          giveUp();
          break;
      }
    });

    return () => hls.destroy();
  }, [hasVideo, inView, handleVideoError]);

  function selectCam(cam: CamId) {
    setMode(cam);
    if (!hasInteracted) setHasInteracted(true);
  }

  return (
    <div className="viewer-demo">
      <div ref={containerRef} className="viewer-camera-stage">
        {hasVideo && (
          /*
           * Transform/opacity висят на обёртке, а не на самом <video>: на
           * Android Chrome/WebView CSS-transform + will-change + opacity-
           * transition прямо на <video> ломает аппаратный видео-overlay —
           * ролик декодируется и играет (currentTime идёт), но на экране
           * остаётся чёрный кадр. На десктопе это не воспроизводится, т.к.
           * там другой compositing-путь. См. issue #22.
           */
          <div
            className="viewer-camera-video absolute inset-0 will-change-transform"
            style={{
              transform: getTransform(mode),
              opacity: videoReady ? 1 : 0,
            }}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              loop
              playsInline
              /*
               * preload="none" и никакого src в разметке: источник
               * подставляет эффект выше, когда блок доехал до экрана. Так
               * браузер не начинает качать видео на маунте.
               */
              preload="none"
              onCanPlay={handleCanPlay}
              onError={handleVideoError}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        {placeholder && (
          <div aria-hidden className="viewer-camera-grid" style={{ transform: getTransform(mode) }}>
            {CAMERAS.map(cam => <div key={cam.id}>0{cam.shortLabel}</div>)}
          </div>
        )}
        {!videoReady && (
          <div role="status" className="absolute inset-0 flex items-center justify-center gap-3">
            <CircleNotch size={24} className="motion-safe:animate-spin" aria-hidden />
            Загрузка видео
          </div>
        )}
        {mode === 'multicam' ? (
          <div className="viewer-camera-choices">
            {CAMERAS.map(cam => (
              <button type="button" key={cam.id} onClick={() => selectCam(cam.id)}
                aria-label={`Развернуть камеру ${cam.shortLabel}`}>
                <span>{cam.label} <CornersOut size={14} aria-hidden /></span>
              </button>
            ))}
            {!hasInteracted && videoReady && <span>Выберите камеру</span>}
          </div>
        ) : (
          <button type="button" onClick={() => setMode('multicam')}
            className="viewer-camera-back" aria-label="Показать все камеры">
            <span><GridFour size={16} aria-hidden />Все камеры</span>
          </button>
        )}
      </div>

      <div className="viewer-cameras" role="group" aria-label="Выбор камеры">
        <button type="button" onClick={() => setMode('multicam')} aria-label="Все камеры" aria-pressed={mode === 'multicam'}>
          <GridFour size={17} aria-hidden />Все
        </button>
        {CAMERAS.map(cam => (
          <button type="button" key={cam.id} onClick={() => selectCam(cam.id)}
            aria-pressed={mode === cam.id} aria-label={cam.label}>
            <VideoCamera size={17} aria-hidden /><span>Камера </span>{cam.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
}
