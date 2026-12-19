import { clockText, mergeTiming, periodText, playbackPosition, STALE_MS, timingAt, type Timing } from './timing';

const point: Timing = {
  at: 1_000, venueId: 'v', venueNumber: 1, boutId: 'one', redScore: 0, blueScore: 0,
  redWarnings: 0, blueWarnings: 0, period: 1, overlay: true, delayMs: 8_000,
  clock: { remainingMs: 94_000, mode: 'countdown', running: true },
};

it('останавливает отсчёт без подтверждения, учитывает паузу, прямой отсчёт и коррекцию', () => {
  expect(clockText(point, 1999)).toBe('01:34');
  expect(clockText(point, 2000)).toBe('01:33');
  expect(clockText(point, 101_000)).toBe(clockText(point, point.at + STALE_MS));
  const paused = { ...point, clock: { ...point.clock!, running: false } };
  expect(clockText(paused, 300_000)).toBe('01:34');
  expect(clockText({ ...point, clock: { ...point.clock!, remainingMs: 1000 } }, 6_000)).toBe('00:00');
  expect(clockText({ ...point, clock: { ...point.clock!, mode: 'countup' } }, 6_000)).toBe('01:39');
  expect(periodText({ ...point, break: true })).toBe('Перерыв');
  expect(periodText({ ...point, period: 2 })).toBe('Период 2');
});

it('выбирает снимок не позднее кадра и не переносит его за границу сброса', () => {
  const update = { ...point, at: 2000, redScore: 2 };
  const reset = { ...point, at: 9000, boutId: null };
  const history = mergeTiming([update, reset], [update, point]);
  expect(history).toEqual([point, update, reset]);
  const timeline = { history, offsetMs: 1000 };
  expect(timingAt(timeline, 999)).toBeUndefined();
  expect(timingAt(timeline, 1999)).toBe(point);
  expect(timingAt(timeline, 2000)).toBe(update);
  expect(timingAt(timeline, 9001)).toBeUndefined();
  const recent = mergeTiming(history, [{ ...point, at: 200_000 }]);
  expect(recent[0]).toBe(reset);
  expect(recent).toHaveLength(2);
  expect(mergeTiming([], Array.from({ length: 300 }, (_, at) => ({ ...point, at })))).toHaveLength(256);
});

it('ориентируется на PROGRAM-DATE-TIME и минимальную задержку оператора', () => {
  expect(playbackPosition({ mediaMs: 5_000, programMs: 60_000 }, 80_000, 5_000).at).toBe(60_000);
  expect(playbackPosition({ mediaMs: 5_000, programMs: 60_000 }, 80_000, 25_000).at).toBe(55_000);
});

it('без меток следует времени кадра даже при остановке, ускорении и перемотке', () => {
  const first = playbackPosition({ mediaMs: 20_000, latencyMs: 21_000 }, 80_000, 8_000);
  expect(first.at).toBe(59_000);
  expect(playbackPosition({ mediaMs: 20_000 }, 115_000, 8_000, first)).toEqual(first);
  expect(playbackPosition({ mediaMs: 21_000 }, 115_000, 8_000, first).at).toBe(60_000);
  expect(playbackPosition({ mediaMs: 16_000 }, 115_000, 8_000, first).at).toBe(55_000);
  expect(playbackPosition({ mediaMs: 63_000 }, 115_000, 8_000, first).at).toBe(102_000);
  expect(playbackPosition({ mediaMs: 20_000 }, 80_000, 12_000).at).toBe(68_000);
});
