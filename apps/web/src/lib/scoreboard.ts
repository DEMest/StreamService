import type { ApiSchemas } from './api';

export const BOUT_STATUS_LABELS: Record<ApiSchemas['BoutStatus'], string> = {
  waiting: 'Ожидание', live: 'LIVE', finished: 'Завершена',
};

export function scoreboardUrl(eventId: string): string {
  return `/events/${encodeURIComponent(eventId)}/scoreboard`;
}
