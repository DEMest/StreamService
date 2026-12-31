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

it('после разрыва сверяет время по двум обновлениям плейлиста и соблюдает задержку оператора', () => {
  const first = playbackPosition({ mediaMs: 40_000, liveEdgeMs: 60_000, latencyMs: 20_000 }, 80_000, 25_000);
  const frozen = playbackPosition({ mediaMs: 40_000, liveEdgeMs: 62_000, latencyMs: 22_000 }, 260_000, 25_000, first);
  expect(frozen.at).toBe(55_000);
  const resumed = playbackPosition({ mediaMs: 42_000, liveEdgeMs: 62_000, latencyMs: 20_000 }, 262_000, 25_000, frozen);
  expect(resumed.at).toBe(57_000);
  const samePlaylist = playbackPosition(
    { mediaMs: 43_000, liveEdgeMs: 62_000, latencyMs: 19_000 }, 263_000, 25_000, resumed,
  );
  expect(samePlaylist.at).toBe(58_000);
  const recovered = playbackPosition(
    { mediaMs: 44_000, liveEdgeMs: 64_000, latencyMs: 20_000 }, 264_000, 25_000, samePlaylist,
  );
  expect(recovered.at).toBe(239_000);
});

it('одиночный скачок оценки задержки не раскрывает новые баллы после перемотки', () => {
  const first = playbackPosition({ mediaMs: 40_000, liveEdgeMs: 60_000, latencyMs: 20_000 }, 80_000, 8_000);
  const rewind = playbackPosition({ mediaMs: 10_000, liveEdgeMs: 62_000, latencyMs: 20_000 }, 82_000, 8_000, first);
  expect(rewind.at).toBe(30_000);
  const playing = playbackPosition({ mediaMs: 12_000, liveEdgeMs: 64_000, latencyMs: 52_000 }, 84_000, 8_000, rewind);
  expect(playing.at).toBe(32_000);
  const outlier = playbackPosition({ mediaMs: 14_000, liveEdgeMs: 66_000, latencyMs: 10_000 }, 86_000, 8_000, playing);
  expect(outlier.at).toBe(34_000);
  const next = playbackPosition({ mediaMs: 16_000, liveEdgeMs: 68_000, latencyMs: 52_000 }, 88_000, 8_000, outlier);
  expect(next.at).toBe(36_000);
});

it('после паузы сохраняет ручную поправку на задержку камеры при обновлении плейлиста', () => {
  const first = playbackPosition({ mediaMs: 40_000, liveEdgeMs: 60_000, latencyMs: 20_000 }, 80_000, 25_000);
  const resumed = playbackPosition({ mediaMs: 42_000, liveEdgeMs: 70_000, latencyMs: 28_000 }, 90_000, 25_000, first);
  const next = playbackPosition({ mediaMs: 44_000, liveEdgeMs: 72_000, latencyMs: 28_000 }, 92_000, 25_000, resumed);
  expect(next.at).toBe(first.at + 4_000);
});
