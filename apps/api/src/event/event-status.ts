export const EVENT_STATUSES = ['waiting', 'live', 'finished'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export function eventStatus({ startedAt, endedAt }: { startedAt: Date | null; endedAt: Date | null }): EventStatus {
  if (endedAt) return 'finished';
  return startedAt ? 'live' : 'waiting';
}
