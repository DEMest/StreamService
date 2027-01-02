import type { Bout } from '@prisma/client';

export type ClockState = Pick<Bout, 'periodNumber' | 'periodSeconds' | 'remainingMs' | 'clockStartedAt'>;

export function clockSnapshot(row: ClockState, now = Date.now()) {
  const elapsed = row.clockStartedAt ? Math.max(0, now - row.clockStartedAt.getTime()) : 0;
  const remainingMs = Math.max(0, row.remainingMs - elapsed);
  return {
    period: row.periodNumber, durationSeconds: row.periodSeconds,
    remainingMs, running: !!row.clockStartedAt && remainingMs > 0,
  };
}
