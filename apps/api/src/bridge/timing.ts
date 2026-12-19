import type { Prisma, Venue } from '@prisma/client';
import type { BoardDto, TimingDto } from './bridge.dto';

export function pointBase(venue: Venue, at: number) {
  return {
    at, venueId: venue.id, venueNumber: venue.number,
    delayMs: venue.overlayDelayMs, overlay: venue.overlayEnabled,
  };
}

export function resetTiming(venue: Venue): TimingDto {
  return {
    ...pointBase(venue, Date.now()), boutId: null, overlay: false,
    redScore: 0, blueScore: 0, redWarnings: 0, blueWarnings: 0,
  };
}

export async function persistTiming(tx: Prisma.TransactionClient, point: TimingDto) {
  const { venueId, boutId, at } = point;
  await tx.timingPoint.create({
    data: { venueId, boutId, at: new Date(at), state: JSON.parse(JSON.stringify(point)) },
  });
}

// Время на табло округлено до секунды. Не записываем в БД обычный ход часов.
export function timingChanged(previous: TimingDto | undefined, point: TimingDto) {
  if (!previous) return true;
  const { at, clock, ...rest } = point;
  const { at: last, clock: before, ...old } = previous;
  const fields = new Set([...Object.keys(rest), ...Object.keys(old)]);
  if ([...fields].some(k => old[k] !== rest[k])) return true;
  if (!clock || !before) return !!clock !== !!before;
  if (clock.running !== before.running || clock.mode !== before.mode) return true;
  if (!clock.running) return clock.remainingMs !== before.remainingMs;
  const elapsed = (at - last) * (clock.mode === 'countdown' ? -1 : 1);
  return Math.abs(before.remainingMs + elapsed - clock.remainingMs) > 1100;
}

export function stopped(board: BoardDto): BoardDto {
  return { ...board, clock: board.clock && { ...board.clock, running: false } };
}
