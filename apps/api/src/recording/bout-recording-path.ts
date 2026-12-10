export const BOUT_RECORDINGS_PREFIX = 'bout-recordings';

export function boutRecordingPrefix(eventId: string, boutId: string, broadcastId: string): string {
  return `${BOUT_RECORDINGS_PREFIX}/${eventId}/${boutId}/${broadcastId}/`;
}
