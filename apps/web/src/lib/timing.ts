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

function clockMs(clock: NonNullable<Timing['clock']>, elapsed: number) {
  const delta = clock.running ? Math.max(0, elapsed) : 0;
  return Math.max(0, clock.remainingMs + (clock.mode === 'countdown' ? -delta : delta));
}

export function clockText(point: Pick<Timing, 'at' | 'clock'>, at: number) {
  const clock = point.clock;
  if (!clock) return '—';
  const countdown = clock.mode === 'countdown';
  const time = clockMs(clock, Math.min(STALE_MS, at - point.at)) / 1000;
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
  /** Конец опубликованного видео на шкале плеера, без экстраполяции по часам. */
  liveEdgeMs?: number;
}

interface Position {
  mediaMs: number;
  at: number;
  calibrationMs?: number;
  anchor?: { edgeMs: number; offsetMs: number };
}

/**
 * Без PROGRAM-DATE-TIME следуем за кадрами. После сна вкладки или разрыва HLS
 * шкала видео может отстать от часов сервера на всё время разрыва. Для новой
 * привязки берём более раннюю из оценок двух последовательных плейлистов.
 */
export function playbackPosition(frame: FrameTime, serverNow: number, delayMs: number, last?: Position): Position {
  const { mediaMs, programMs, latencyMs, liveEdgeMs } = frame;
  if (last?.mediaMs === mediaMs) return last;
  if (programMs != null) return { mediaMs, at: Math.min(programMs, serverNow - delayMs) };

  // Часть ручной задержки сверх отставания плеера компенсирует камеру.
  // При паузе увеличивается только отставание плеера.
  const calibrationMs = last?.calibrationMs ?? (latencyMs == null ? undefined : Math.max(0, delayMs - latencyMs));
  const estimate = serverNow - Math.max(delayMs, (latencyMs ?? 0) + (calibrationMs ?? 0));
  const projected = last ? last.at + mediaMs - last.mediaMs : estimate;
  const at = Math.min(estimate, projected);
  if (liveEdgeMs == null || latencyMs == null || (last && mediaMs < last.mediaMs)) {
    return { mediaMs, at, calibrationMs };
  }

  const previous = last?.anchor;
  if (previous?.edgeMs === liveEdgeMs) return { mediaMs, at, calibrationMs, anchor: previous };
  return {
    mediaMs, calibrationMs,
    at: previous && liveEdgeMs > previous.edgeMs ? Math.min(estimate, previous.offsetMs + mediaMs) : at,
    anchor: { edgeMs: liveEdgeMs, offsetMs: estimate - mediaMs },
  };
}

export function timingAt(timeline: Pick<Timeline, 'history'>, at: number) {
  for (let i = timeline.history.length - 1; i >= 0; i--) {
    const point = timeline.history[i];
    if (point.at <= at) return point.boutId && point.overlay ? point : undefined;
  }
}

// В записи хранятся переходы, а не ежесекундные пакеты. Восстанавливаем
// снимок на момент кадра без ограничения давности, которое нужно в эфире.
export function recordingTimingAt(recording: ApiSchemas['BoutRecordingTimingDto'], boutId: string, seconds: number) {
  if (!recording.settings.overlay) return;
  const at = recording.videoStartMs + Math.round(seconds * 1000);
  const point = timingAt({ history: recording.points }, at);
  if (!point || point.boutId !== boutId || point.venueId !== recording.settings.venueId) return;
  const clock = point.clock;
  return { ...point, at, clock: clock && { ...clock, remainingMs: clockMs(clock, at - point.at) } };
}
