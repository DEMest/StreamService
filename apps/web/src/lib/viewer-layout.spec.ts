import { computeCanvasLayout } from './canvas-layout-presets';
import { cameraPages, ordered, type Preset } from './viewer-layout';

it('не оставляет пустых мест и сохраняет исходный порядок новых каналов', () => {
  const sources = ['new', 'b', 'a', 'other'];
  expect(ordered(sources, ['a', 'gone', 'b'], id => id)).toEqual(['a', 'b', 'new', 'other']);
  expect(sources).toEqual(['new', 'b', 'a', 'other']);
});

it.each<Preset>(['grid', 'lead', 'row', 'stack'])('%s сохраняет 16:9 без наложений и выхода за границы', preset => {
  for (let count = 1; count <= 16; count++) {
    const { tiles, aspect } = computeCanvasLayout(count, { isMobile: false, preset });
    expect(tiles).toHaveLength(count);
    tiles.forEach((t, i) => {
      expect(t.w / t.h).toBeCloseTo(16 / 9);
      expect(t.x + t.w).toBeLessThanOrEqual(1.00001);
      expect(t.y + t.h).toBeLessThanOrEqual(1 / aspect + 0.00001);
      for (const prev of tiles.slice(0, i)) {
        expect(prev.x + prev.w <= t.x || prev.y + prev.h <= t.y).toBe(true);
      }
    });
  }
});

it('главная камера занимает два ряда, телефон использует компактную сетку', () => {
  const { tiles } = computeCanvasLayout(3, { preset: 'lead', isMobile: false });
  expect(tiles[0].w).toBeGreaterThan(tiles[1].w);
  expect(tiles[0].h).toBeCloseTo(tiles[2].y + tiles[2].h);
  expect(computeCanvasLayout(3, { preset: 'lead', isMobile: true }).tiles.map(t => t.w)).toEqual(computeCanvasLayout(3, { isMobile: false }).tiles.map(t => t.w));
});

it.each([[2, 2], [3, 2], [4, 2], [5, 3], [6, 3], [7, 3], [9, 3], [10, 4], [12, 4], [13, 4], [16, 4]])(
  '%i камер в %i столбца, неполный ряд по центру', (count, columns) => {
    const { tiles } = computeCanvasLayout(count, { isMobile: false });
    expect(tiles.filter(t => t.y === 0)).toHaveLength(columns);
    const lastRow = tiles.filter(t => t.y === tiles[count - 1].y);
    expect(lastRow[0].x + tiles[count - 1].x + tiles[count - 1].w).toBeCloseTo(1);
    expect(new Set(tiles.map(t => t.y)).size).toBe(Math.ceil(count / columns));
  },
);

it('большая сетка заменяет узкие раскладки и не теряет камеры на последней странице', () => {
  const sources = Array.from({ length: 19 }, (_, i) => String(i));
  const pages = cameraPages(sources, false, id => id);
  expect(pages.map(page => page.length)).toEqual([16, 3]);
  expect(pages.flat()).toEqual(sources);
  expect(computeCanvasLayout(16, { isMobile: false, preset: 'row' }))
    .toEqual(computeCanvasLayout(16, { isMobile: false }));
});

it('не разрезает четверти одного эфира между страницами и сохраняет порядок кнопок внутри группы', () => {
  const sources = ['a', 'b', 'a', 'a', 'c', 'c', 'c', 'c', 'd'];
  expect(cameraPages(sources, true, id => id)).toEqual([['a', 'b', 'a', 'a'], ['c', 'c', 'c', 'c'], ['d']]);
  expect(cameraPages(['a', 'b', 'c', 'c', 'c'], true, id => id)).toEqual([['a', 'b'], ['c', 'c', 'c']]);
});
