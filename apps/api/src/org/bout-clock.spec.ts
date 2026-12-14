import { clockSnapshot } from '../event/bout-clock';
import { changeClock } from './studio-scoreboard.service';

const initial = { periodNumber: 1, periodSeconds: 180, remainingMs: 180000, clockStartedAt: null };
const live = { ...initial, ...changeClock(initial, { kind: 'resumeClock', revision: 0 }, new Date(1000)) };

it('preserves milliseconds across pause and resume and stops at zero', () => {
  const paused = { ...live, ...changeClock(live, { kind: 'pauseClock', revision: 1 }, new Date(2345)) };
  expect(clockSnapshot(paused, 30000).remainingMs).toBe(178655);
  const resumed = { ...paused, ...changeClock(paused, { kind: 'resumeClock', revision: 2 }, new Date(30000)) };
  expect(clockSnapshot(resumed, 208655)).toMatchObject({ remainingMs: 0, running: false });
  expect(() => changeClock(resumed, { kind: 'resumeClock', revision: 3 })).toThrow();
});

it('applies duration on reset and carries it into the next period', () => {
  const reset = { ...live, ...changeClock(live, { kind: 'resetClock', durationSeconds: 90, revision: 1 }) };
  expect(reset).toMatchObject({ remainingMs: 90000, periodNumber: 1, clockStartedAt: null });
  expect(changeClock(reset, { kind: 'nextPeriod', revision: 2 })).toMatchObject({ periodNumber: 2, remainingMs: 90000 });
});
