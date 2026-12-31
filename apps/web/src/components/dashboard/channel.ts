export function channelName(stream: { name: string; slug: string }) {
  return stream.name?.trim() || stream.slug || 'Основной поток';
}

export function recordingPaused(stream: {
  isLive: boolean; recordingEnabled: boolean; recordingMode?: string; currentBroadcastId?: string | null;
}) {
  return !stream.isLive && stream.recordingEnabled && stream.recordingMode === 'manual' && !!stream.currentBroadcastId;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3));
  let value = bytes / 1000 ** i;
  let digits = i >= 3 && value < 100 ? 1 : 0;
  if (Number(value.toFixed(digits)) >= 1000 && i < units.length - 1) {
    i += 1;
    value = bytes / 1000 ** i;
    digits = value < 100 ? 1 : 0;
  }
  return `${value.toFixed(digits).replace('.', ',')} ${units[i]}`;
}
