import { computeCanvasLayout } from './canvas-layout-presets';
import { ordered, type Preset } from './viewer-layout';

it('не оставляет пустых мест и сохраняет исходный порядок новых каналов', () => {
  const sources = ['new', 'b', 'a', 'other'];
  expect(ordered(sources, ['a', 'gone', 'b'], id => id)).toEqual(['a', 'b', 'new', 'other']);
  expect(sources).toEqual(['new', 'b', 'a', 'other']);
});

it.each<Preset>(['grid', 'lead', 'row', 'stack'])('%s сохраняет 16:9 без наложений и выхода за границы', preset => {
  for (const count of [1, 2, 3, 4]) {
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

it('главная камера занимает два ряда, на телефоне сохраняется один столбец', () => {
  const { tiles } = computeCanvasLayout(3, { preset: 'lead', isMobile: false });
  expect(tiles[0].w).toBeGreaterThan(tiles[1].w);
  expect(tiles[0].h).toBeCloseTo(tiles[2].y + tiles[2].h);
  expect(computeCanvasLayout(3, { preset: 'lead', isMobile: true }).tiles.map(t => t.w)).toEqual([1, 1, 1]);
});
