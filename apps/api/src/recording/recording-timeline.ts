export type RecordingSourceTime = {
  startMs: number;
  durationSeconds: number;
  offsetSeconds: number;
};

// MediaMTX в Docker пишет UTC с точностью до секунды. В архивном scratch
// сохраняем исходное имя после порядкового префикса.
export function recordingStartMs(name: string): number | undefined {
  const match = /^(?:seg-\d+-)?(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.mp4$/.exec(name);
  if (!match) return undefined;
  const [, date, hour, minute, second] = match;
  const ms = Date.parse(`${date}T${hour}:${minute}:${second}Z`);
  return Number.isFinite(ms) ? ms : undefined;
}

// Имена округлены вниз до секунды, длительность измеряется по дорожкам.
const MAX_CLOCK_GAP_MS = 1_000;

export function recordingWindow(
  timeline: readonly RecordingSourceTime[], startMs: number, endMs: number, kind: 'live' | 'archive' = 'live',
): { offsetSeconds: number; durationSeconds: number; interruptedAtMs?: number } | undefined {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return undefined;
  const first = timeline.findIndex((source) => source.startMs <= startMs
    && startMs < source.startMs + source.durationSeconds * 1000);
  if (first === -1) return undefined;
  const offsetSeconds = timeline[first].offsetSeconds + (startMs - timeline[first].startMs) / 1000;

  for (let i = first; i < timeline.length; i++) {
    const source = timeline[i];
    const sourceEndMs = source.startMs + source.durationSeconds * 1000;
    const next = timeline[i + 1];
    if (sourceEndMs < endMs) {
      // Перекрытие часов не даёт надёжной границы. В живом файле конец
      // может ещё дописаться, поэтому обрезаем только готовый архив.
      if (next && next.startMs < sourceEndMs - MAX_CLOCK_GAP_MS) return undefined;
      if (next && next.startMs <= sourceEndMs + MAX_CLOCK_GAP_MS && next.startMs < endMs) continue;
      if (kind !== 'archive') return undefined;
    }
    const durationSeconds = source.offsetSeconds + (Math.min(endMs, sourceEndMs) - source.startMs) / 1000 - offsetSeconds;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return undefined;
    const interrupted = sourceEndMs < endMs && (next?.startMs ?? endMs) > sourceEndMs + MAX_CLOCK_GAP_MS;
    return {
      offsetSeconds, durationSeconds,
      ...(interrupted && { interruptedAtMs: Math.floor(sourceEndMs) }),
    };
  }
}
