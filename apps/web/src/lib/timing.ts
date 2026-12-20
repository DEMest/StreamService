import type { ApiSchemas } from './api';

/** Публичный снимок одного ковра. Все метки времени приведены API к часам сервера. */
export type Timing = ApiSchemas['TimingDto'];
export type OverlayStyle = ApiSchemas['OverlayStyleDto'];
export type OverlaySettings = ApiSchemas['VenueOverlayDto'];

export interface Timeline {
  offsetMs: number;
  history: Timing[];
  settings?: OverlaySettings;
}

export const STALE_MS = 20_000;

/** Окно API — две минуты. При обрыве связи сохраняем последнее состояние. */
export function mergeTiming(known: Timing[], incoming: Timing[]): Timing[] {
  const venues = new Map<string, Map<number, Timing>>();
  for (const point of [...known, ...incoming]) {
    let rows = venues.get(point.venueId);
    if (!rows) {
      rows = new Map();
      venues.set(point.venueId, rows);
    }
    rows.set(point.at, point);
  }
  return Array.from(venues.values()).flatMap(rows => {
    const history = Array.from(rows.values()).sort((a, b) => a.at - b.at);
    const cutoff = history[history.length - 1].at - 120_000;
    // При остановке таймера между снимками может пройти несколько минут.
    const first = history.findIndex(point => point.at >= cutoff);
    return history.slice(Math.max(first - 1, history.length - 256, 0));
  });
}

export function latestTiming(timeline?: Timeline, boutId?: string) {
  const point = timeline?.history.at(-1);
  return point?.boutId && (!boutId || point.boutId === boutId) ? point : undefined;
}

export function clockText(point: Pick<Timing, 'at' | 'clock'>, at: number) {
  const clock = point.clock;
  if (!clock) return '—';
  const elapsed = clock.running ? Math.max(0, Math.min(STALE_MS, at - point.at)) : 0;
  const countdown = clock.mode === 'countdown';
  const time = Math.max(0, clock.remainingMs + (countdown ? -elapsed : elapsed)) / 1000;
  const seconds = countdown ? Math.ceil(time) : Math.floor(time);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function periodText(point: Partial<Timing>) {
  if (point.break) return 'Перерыв';
  if (point.overtime) return 'Доп. время';
  if (point.redInjury || point.blueInjury) return 'Мед. пауза';
  if (point.redChallenge || point.blueChallenge) return 'Челлендж';
  return point.period ? `Период ${point.period}` : '';
}

export interface FrameTime {
  mediaMs: number;
  programMs?: number;
  latencyMs?: number;
}

interface Position {
  mediaMs: number;
  at: number;
}

/**
 * Без PROGRAM-DATE-TIME опорой служит отставание от живого края. Продвигаемся
 * только с кадрами, включая паузы, перемотку и ускоренный догон. Не переносим
 * счёт вперёд при временно заниженной оценке задержки hls.js.
 */
export function playbackPosition(frame: FrameTime, serverNow: number, delayMs: number, last?: Position): Position {
  const { mediaMs, programMs, latencyMs } = frame;
  if (last?.mediaMs === mediaMs) return last;
  const estimate = serverNow - Math.max(delayMs, latencyMs ?? 0);
  const projected = last ? last.at + mediaMs - last.mediaMs : estimate;
  const at = programMs == null ? Math.min(estimate, projected) : Math.min(programMs, serverNow - delayMs);
  return { mediaMs, at };
}

export function timingAt(timeline: Timeline, at: number) {
  for (let i = timeline.history.length - 1; i >= 0; i--) {
    const point = timeline.history[i];
    if (point.at <= at) return point.boutId && point.overlay ? point : undefined;
  }
}
