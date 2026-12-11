import { Prisma } from '@prisma/client';

export const EVENT_STATUSES = ['waiting', 'live', 'finished'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export function eventStatus({ startedAt, endedAt }: { startedAt: Date | null; endedAt: Date | null }): EventStatus {
  if (endedAt) return 'finished';
  return startedAt ? 'live' : 'waiting';
}

export const eventStatusWhereSql = {
  live: Prisma.sql`e."startedAt" IS NOT NULL AND e."endedAt" IS NULL`,
  finished: Prisma.sql`e."endedAt" IS NOT NULL`,
  waiting: Prisma.sql`e."startedAt" IS NULL AND e."endedAt" IS NULL`,
} satisfies Record<EventStatus, Prisma.Sql>;
