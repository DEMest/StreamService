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
export const UWW_PADDING_MS = 10_000;

// Safari с нативным HLS не даёт hls.playingDate. Вычисляем одну шкалу
// для всех плееров, включая снятые до появления метки первого кадра клипы.
export function boutPlaybackWindow(playlist: string, startMs: number, endMs: number, paddedFinish: boolean) {
  const firstFrame = Date.parse(/^#EXT-X-PROGRAM-DATE-TIME:(.+)$/m.exec(playlist)?.[1] ?? '');
  let durationMs = 0;
  for (const [, seconds] of playlist.matchAll(/^#EXTINF:(\d+(?:\.\d+)?),/gm)) {
    durationMs += Math.round(Number(seconds) * 1000);
  }
  // В старом файле известна только длительность. При смене пары и обрыве
  // последний кадр совпадает с концом, при победе оцениваем запас после него.
  const estimatedEnd = endMs + (paddedFinish ? UWW_PADDING_MS : 0);
  const videoStartMs = Number.isFinite(firstFrame) ? firstFrame : Math.min(startMs, estimatedEnd - durationMs);
  return { videoStartMs, videoEndMs: durationMs ? videoStartMs + durationMs : endMs };
}

export type ClipPadding = { beforeMs: number; afterMs: number };
type RecordingWindow = {
  offsetSeconds: number;
  durationSeconds: number;
  boutOffsetSeconds?: number;
  interruptedAtMs?: number;
};

export function recordingWindow(
  timeline: readonly RecordingSourceTime[], startMs: number, endMs: number, kind: 'live' | 'archive' = 'live',
  padding?: ClipPadding,
): RecordingWindow | undefined {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return undefined;
  // Сначала ищем сам старт. Запас не должен подменить его кадрами до обрыва.
  const first = timeline.findIndex((source) => source.startMs <= startMs
    && startMs < source.startMs + source.durationSeconds * 1000);
  if (first === -1) return undefined;
  const clipStart = startMs - (padding?.beforeMs ?? 0);
  const clipEnd = endMs + (padding?.afterMs ?? 0);
  let head = timeline[first];
  for (let i = first - 1; i >= 0 && clipStart < head.startMs; i--) {
    const previous = timeline[i];
    const previousEndMs = previous.startMs + previous.durationSeconds * 1000;
    if (clipStart >= previousEndMs || Math.abs(head.startMs - previousEndMs) > MAX_CLOCK_GAP_MS) break;
    head = previous;
  }
  const offsetSeconds = head.offsetSeconds + Math.max(0, clipStart - head.startMs) / 1000;
  const boutOffsetSeconds = timeline[first].offsetSeconds + (startMs - timeline[first].startMs) / 1000;

  for (let i = first; i < timeline.length; i++) {
    const source = timeline[i];
    const sourceEndMs = source.startMs + source.durationSeconds * 1000;
    const next = timeline[i + 1];
    if (sourceEndMs < clipEnd) {
      // Перекрытие часов не даёт надёжной границы. В живом файле конец
      // может ещё дописаться, поэтому обрезаем только готовый архив.
      if (next && next.startMs < sourceEndMs - MAX_CLOCK_GAP_MS) {
        if (sourceEndMs < endMs) return undefined;
      } else if (next && next.startMs <= sourceEndMs + MAX_CLOCK_GAP_MS && next.startMs < clipEnd) continue;
      if (kind !== 'archive') return undefined;
    }
    const endOffset = source.offsetSeconds + (Math.min(clipEnd, sourceEndMs) - source.startMs) / 1000;
    const durationSeconds = endOffset - offsetSeconds;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return undefined;
    const interrupted = sourceEndMs < endMs && (next?.startMs ?? endMs) > sourceEndMs + MAX_CLOCK_GAP_MS;
    return {
      offsetSeconds, durationSeconds,
      ...(offsetSeconds < boutOffsetSeconds && { boutOffsetSeconds }),
      ...(interrupted && { interruptedAtMs: Math.floor(sourceEndMs) }),
    };
  }
}
