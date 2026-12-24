import type { Preset } from './viewer-layout';

// Координаты и размеры выражены в долях ширины общей области.
// Плеер и предпросмотр Студии используют одинаковые пропорции без обрезки.
export interface TileRect { x: number; y: number; w: number; h: number }

export interface CanvasLayout {
  tiles: TileRect[];
  aspect: number;
}

export const TILE_ASPECT = 16 / 9;
const GAP = .003;

export function tileStyle({ x, y, w, h }: TileRect, aspect: number, quad?: number | null) {
  if (quad) {
    w /= 2;
    h /= 2;
    if (quad % 2 === 0) x += w;
    if (quad > 2) y += h;
  }
  return {
    left: `${100 * x}%`, top: `${100 * y * aspect}%`,
    width: `${100 * w}%`, height: `${100 * h * aspect}%`,
  };
}

function gridLayout(count: number, columns: number): CanvasLayout {
  const rows = Math.ceil(count / columns);
  const w = (1 - (columns - 1) * GAP) / columns;
  const h = w / TILE_ASPECT;
  return {
    aspect: 1 / (rows * h + (rows - 1) * GAP),
    tiles: Array.from({ length: count }, (_, i) => {
      const row = Math.floor(i / columns);
      const n = Math.min(columns, count - row * columns);
      const x = (i % columns + (columns - n) / 2) * (w + GAP);
      return { x, y: row * (h + GAP), w, h };
    }),
  };
}

export function computeCanvasLayout(tileCount: number, opts: { isMobile: boolean; preset?: Preset }): CanvasLayout {
  if (tileCount <= 0) return { tiles: [], aspect: TILE_ASPECT };
  if (tileCount === 1) return gridLayout(1, 1);
  // Ряд или столбец из пяти и более окон даёт слишком мелкое видео.
  if (tileCount > 4 || opts.isMobile) return gridLayout(tileCount, Math.ceil(Math.sqrt(tileCount)));
  if (opts.preset === 'stack') return gridLayout(tileCount, 1);
  if (opts.preset === 'row') return gridLayout(tileCount, tileCount);
  if (opts.preset === 'lead') {
    const count = tileCount - 1;
    // Высота большой камеры равна высоте правой колонки с зазорами.
    const w = count === 1 ? (1 - GAP) / 3 : (1 - GAP - (count - 1) * GAP * TILE_ASPECT) / tileCount;
    const width = 1 - GAP - w;
    const height = width / TILE_ASPECT;
    const h = w / TILE_ASPECT;
    return {
      aspect: 1 / height,
      tiles: [
        { x: 0, y: 0, w: width, h: height },
        ...Array.from({ length: count }, (_, i) => ({
          x: width + GAP, y: count === 1 ? (height - h) / 2 : i * (h + GAP), w, h,
        })),
      ],
    };
  }
  return gridLayout(tileCount, 2);
}
