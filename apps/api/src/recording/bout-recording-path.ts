import { VOD_PLAYLIST } from './hls-vod';

export const BOUT_RECORDINGS_PREFIX = 'bout-recordings';
export const BOUT_PREVIEW = 'preview.jpg';

export function boutRecordingPrefix(eventId: string, boutId: string, broadcastId: string): string {
  return `${BOUT_RECORDINGS_PREFIX}/${eventId}/${boutId}/${broadcastId}/`;
}

// Конец доступного видео относится к конкретному файлу. Сохраняем его вместе
// с манифестом, не меняя время финиша схватки и публичный адрес vod.m3u8.
export function boutPlaylist(interruptedAtMs?: number): string {
  return interruptedAtMs === undefined ? VOD_PLAYLIST : `partial-${interruptedAtMs}.m3u8`;
}

export function boutInterruption(manifestPath: string): Date | undefined {
  const match = /(?:^|\/)partial-(\d{1,15})\.m3u8$/.exec(manifestPath);
  return match ? new Date(Number(match[1])) : undefined;
}
