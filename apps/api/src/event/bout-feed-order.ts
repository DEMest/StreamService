import { Prisma } from '@prisma/client';
import { decodeCursor } from '../common/api/cursor';
import { eventBoutsSql } from './bout-feed-filters';
import { type BoutFeedQueryDto, EVENT_ID_PATTERN } from './event-feed.dto';

const RECENT_BOUT_MS = 15 * 60 * 1000;

export interface BoutFeedPosition {
  id: string;
  group: number;
  timeKey: number;
  sequenceKey: number;
  venueNumber: number;
}

export interface BoutFeedPage {
  revision: string;
  rows: BoutFeedPosition[];
}

interface BoutCursor extends BoutFeedPosition {
  eventId: string;
  asOf: number;
  revision: string;
}

function isEventId(value: unknown): value is string {
  return typeof value === 'string' && EVENT_ID_PATTERN.test(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function readBoutCursor(raw: string, eventId: string): BoutCursor {
  return decodeCursor(raw, (value): value is BoutCursor => {
    if (!value || typeof value !== 'object') return false;
    const cursor = value as Partial<BoutCursor>;
    return cursor.eventId === eventId && isEventId(cursor.id)
      && isInteger(cursor.group, 0, 2)
      && isInteger(cursor.timeKey, -8640000000000000, Number.MAX_SAFE_INTEGER)
      && isInteger(cursor.sequenceKey, -2147483648, 2147483648)
      && isInteger(cursor.venueNumber, -2147483648, 2147483647)
      && typeof cursor.revision === 'string' && /^[a-f0-9]{32}$/.test(cursor.revision)
      && isInteger(cursor.asOf, 0, Date.parse('9999-12-31T23:59:59.999Z'));
  });
}

/**
 * Keyset по вычисляемым ключам. Час начала листания фиксирует окно «недавно»
 * и порядок при обычном переходе статуса. Версия меняется при правках ключей
 * порядка или состава ленты; счёт и другие поля карточки в неё не входят.
 */
export function boutFeedPageSql(
  eventId: string,
  asOf: number,
  limit: number,
  cursor?: BoutFeedPosition,
  filters: Prisma.Sql = Prisma.empty,
  section?: BoutFeedQueryDto['section'],
): Prisma.Sql {
  const before = new Date(asOf).toISOString().slice(0, -1);
  const since = new Date(asOf - RECENT_BOUT_MS).toISOString().slice(0, -1);
  const byFinish = section === 'recordings'
    ? Prisma.sql`b."endedAt" IS NOT NULL`
    : Prisma.sql`b."endedAt" BETWEEN ${since}::timestamp AND ${before}::timestamp`;
  const afterCursor = cursor ? Prisma.sql`
    WHERE ("group", "timeKey", "sequenceKey", "venueNumber", id)
        > (${cursor.group}, ${cursor.timeKey}, ${cursor.sequenceKey}, ${cursor.venueNumber}, ${cursor.id})
  ` : Prisma.empty;

  const order = Prisma.sql`"group", "timeKey", "sequenceKey", "venueNumber", id`;

  return Prisma.sql`
    WITH classified AS (
      SELECT b.id, b."scheduledAt", b."endedAt", b.sequence, v.number AS "venueNumber",
        CASE
          WHEN ${byFinish} THEN 1
          WHEN b."startedAt" <= ${before}::timestamp AND (b."endedAt" IS NULL OR b."endedAt" > ${before}::timestamp) THEN 0
          ELSE 2
        END AS "group"
      ${eventBoutsSql(eventId)}
      ${filters}
    ), ranked AS (
      SELECT id, "group", "venueNumber",
        COALESCE(
          CASE WHEN "group" = 1 THEN -EXTRACT(EPOCH FROM "endedAt")
               ELSE EXTRACT(EPOCH FROM "scheduledAt") END * 1000,
          9007199254740991
        )::double precision AS "timeKey",
        COALESCE(sequence::bigint, 2147483648)::double precision AS "sequenceKey"
      FROM classified
    ), page AS (
      SELECT * FROM ranked
      ${afterCursor}
      ORDER BY ${order}
      LIMIT ${limit}
    )
    SELECT
      (SELECT md5(COALESCE(string_agg(to_jsonb(ranked)::text, ',' ORDER BY id), '')) FROM ranked) AS revision,
      COALESCE(jsonb_agg(to_jsonb(page) ORDER BY ${order}), '[]'::jsonb) AS rows
    FROM page
  `;
}
