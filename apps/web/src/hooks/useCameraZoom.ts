import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { ViewMode } from '@/components/ViewSwitcher';
import { QUAD, venueViewMode } from '@/lib/bout-media';

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
type Zoom<T> = { id: T; from?: T; next?: T; start: Box; stageHeight: number };
const DURATION_MS = 210;
const MAX_STEP_MS = 1000 / 30;

function relative(box: Box, stage: Box) {
  return { width: box.width, height: box.height, left: box.left - stage.left, top: box.top - stage.top };
}

function cameraBox(grid: HTMLElement, id: string) {
  return Array.from(grid.querySelectorAll<HTMLElement>('[data-camera-id]'))
    .find(el => el.dataset.cameraId === id)?.getBoundingClientRect();
}

// Перемещаем сетку целиком. Вместе с видео движутся соседние ковры и их табло,
// включая четверти одного составного кадра. Панель управления остаётся на месте.
function frame(grid: Box, camera: Box, target: Box) {
  const scale = Math.min(target.width / camera.width, target.height / camera.height);
  const x = target.left + target.width / 2 - (camera.left - grid.left + camera.width / 2) * scale;
  const y = target.top + target.height / 2 - (camera.top - grid.top + camera.height / 2) * scale;
  return { x, y, scale };
}

// Смена кегля на каждом кадре заставляет WebKit заново рисовать текст всех
// табло. Измеряем обе раскладки один раз и двигаем готовые панели вместе с видео.
function prepareScores(grid: HTMLElement, from: number, to: number) {
  if (from === to) return;
  const boards = Array.from(grid.querySelectorAll<HTMLElement>('.watch-timing [data-board-position] > div'));
  if (!boards.length) return;
  const frames = new Set(boards.map(board => board.closest<HTMLElement>('.watch-timing')!));
  function measure(scale: number) {
    frames.forEach(frame => frame.style.setProperty('--camera-scale', String(scale)));
    return boards.map(board => board.getBoundingClientRect());
  }
  const start = measure(from);
  const end = measure(to);
  return {
    draw(progress: number, scale: number) {
      // Родитель уже масштабирует табло. Компенсируем только разницу размеров.
      const remaining = (1 - progress) * from / scale;
      boards.forEach((board, i) => {
        const { width, height } = end[i];
        if (!width || !height) return;
        const x = 1 + (start[i].width / width - 1) * remaining;
        const y = 1 + (start[i].height / height - 1) * remaining;
        board.style.transform = `scale(${x}, ${y})`;
      });
    },
    clear() {
      boards.forEach(board => { board.style.transform = ''; });
      frames.forEach(frame => frame.style.removeProperty('--camera-scale'));
    },
  };
}

export function useCameraZoom<T extends string>(
  focus: T | undefined,
  measure: (node: HTMLElement, id: T, focused: boolean) => Box | undefined = cameraBox,
) {
  const grid = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<Zoom<T>>();
  const crop = useRef<number[]>();
  const finish = useCallback(() => setZoom(undefined), []);

  function prepare(next?: T) {
    if (next === focus) return;
    const node = grid.current;
    const id = next ?? focus;
    if (!node || !id || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return finish();
    }
    const from = next && focus;
    const camera = measure(node, from ?? id, !!focus && !zoom);
    const stage = node.parentElement?.getBoundingClientRect();
    if (!camera?.width || !stage) return finish();
    setZoom({ id, from, next, start: relative(camera, stage), stageHeight: stage.height });
    return true;
  }

  useLayoutEffect(() => {
    if (!zoom) {
      crop.current = undefined;
      return;
    }
    const node = grid.current;
    const stage = node?.parentElement;
    const camera = node && measure(node, zoom.id, false);
    if (!node || !stage || !camera?.width || !camera.height || zoom.next !== focus) return finish();

    const area = stage.getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
    // У четвертей одного видео общий декодер. При смене камеры перемещаем
    // видимое окно по исходному кадру, без промежуточного возврата к сетке.
    const origin = zoom.from ? measure(node, zoom.from, false) : camera;
    if (!origin?.width || !origin.height) return finish();
    const from = frame(bounds, origin, zoom.start);
    const to = frame(bounds, camera, relative(focus ? area : camera, area));
    function edges(box: Box) {
      const { left, top } = relative(box, bounds);
      return [top, bounds.width - left - box.width, bounds.height - top - box.height, left];
    }
    const startCrop = crop.current ?? edges(zoom.from || !focus ? origin : bounds);
    const endCrop = edges(focus ? camera : bounds);

    // При изменении высоты плеера cqh пересчитывает сетку. Фиксируем её размеры
    // и двигаем оба элемента в одном кадре, чтобы в WebKit они не расходились.
    node.style.width = `${bounds.width}px`;
    node.style.height = `${bounds.height}px`;
    node.style.margin = '0';
    node.dataset.cameraZoom = '';
    const scores = prepareScores(node, from.scale, to.scale);
    let last = performance.now();
    let elapsed = 0;
    let raf: number;
    const draw = (now: number) => {
      // Подключение соседних потоков может задержать кадр. Ограничиваем
      // шаг, чтобы после задержки камера не прыгала сразу в конец движения.
      elapsed += Math.min(MAX_STEP_MS, Math.max(0, now - last));
      last = now;
      const progress = Math.min(1, elapsed / DURATION_MS);
      // Небольшой разгон и мягкая остановка без резкого скачка в первом кадре.
      const ease = progress + progress * progress * (1 - progress);
      const mix = (a: number, b: number) => a + (b - a) * ease;
      const x = mix(from.x, to.x);
      const y = mix(from.y, to.y);
      const scale = mix(from.scale, to.scale);
      node.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
      node.style.setProperty('--camera-scale', String(scale));
      scores?.draw(ease, scale);
      // Когда пропорции плеера отличаются от видео, соседние камеры должны
      // плавно уходить за границу кадра и не попадать в чёрные поля.
      crop.current = startCrop.map((edge, i) => mix(edge * from.scale, endCrop[i] * to.scale) / scale);
      node.style.clipPath = `inset(${crop.current.map(edge => `${edge}px`).join(' ')})`;
      if (zoom.stageHeight !== area.height) stage.style.height = `${mix(zoom.stageHeight, area.height)}px`;
      if (progress === 1) finish();
      else raf = window.requestAnimationFrame(draw);
    };
    draw(last);
    window.addEventListener('resize', finish);
    return () => {
      window.removeEventListener('resize', finish);
      window.cancelAnimationFrame(raf);
      scores?.clear();
      node.style.width = node.style.height = node.style.margin = '';
      node.style.transform = node.style.clipPath = '';
      delete node.dataset.cameraZoom;
      node.style.removeProperty('--camera-scale');
      stage.style.height = '';
    };
  }, [zoom, focus, measure, finish]);

  return { grid, prepare, finish, moving: !!zoom, from: zoom?.from };
}

// В отдельном эфире и архиве нет плиток. Четверти считаем по видимому видео
// без чёрных полей, используя те же координаты, что и при вырезании из кадра.
function quadrantBox(grid: HTMLElement, id: keyof typeof QUAD, focused: boolean) {
  const box = grid.getBoundingClientRect();
  if (focused) return box;
  const video = grid.querySelector('video');
  if (!video?.videoWidth || !video.videoHeight) return;
  const aspect = video.videoWidth / video.videoHeight;
  const width = Math.min(box.width, box.height * aspect) / 2;
  const height = width / aspect;
  const [x, y] = QUAD[id];
  return {
    left: box.left + box.width / 2 + (x - 1) * width,
    top: box.top + box.height / 2 + (y - 1) * height,
    width, height,
  };
}

export function useCompositeZoom(mode: ViewMode, onChange: (mode: ViewMode) => void) {
  const zoom = useCameraZoom(mode === 'multicam' ? undefined : mode, quadrantBox);
  function select(next: ViewMode) {
    zoom.prepare(next === 'multicam' ? undefined : next);
    onChange(next);
  }
  function toggle(event: MouseEvent<HTMLDivElement>) {
    if (mode !== 'multicam') return select('multicam');
    const box = event.currentTarget.getBoundingClientRect();
    const column = event.clientX < box.left + box.width / 2 ? 0 : 1;
    const row = event.clientY < box.top + box.height / 2 ? 0 : 1;
    select(venueViewMode(1 + column + 2 * row));
  }
  return { grid: zoom.grid, displayMode: zoom.moving ? 'multicam' as const : mode, select, toggle };
}
