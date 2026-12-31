import { Prisma } from '@prisma/client';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { boutFeedFiltersSql, publicRecordingSql } from './bout-feed-filters';
import { EVENT_ID_PATTERN } from './event-feed.dto';

export interface ProfileFilter { section?: 'schedule' | 'recordings' }

interface HistoryPosition {
  id: string;
  recorded?: boolean;
  priority?: number;
  time?: number;
}

interface HistoryCursor extends Omit<HistoryPosition, 'id'> {
  boutId: string;
  asOf?: number;
}

// У профиля из прежней ленты ключом продолжения остаётся только id.
// В каталоге фиксируем момент открытия, чтобы начавшаяся или завершённая
// между запросами схватка не переместилась на уже просмотренную страницу.
export function athleteHistory(eventId: string, athleteId: string, query: CursorQueryDto, catalog?: ProfileFilter) {
  const pos = query.cursor === undefined ? undefined : decodeCursor(query.cursor, (value): value is HistoryCursor => {
    if (!value || typeof value !== 'object') return false;
    const c = value as Record<string, unknown>;
    if (c.eventId !== eventId || c.athleteId !== athleteId || c.section !== catalog?.section ||
        typeof c.boutId !== 'string' || !EVENT_ID_PATTERN.test(c.boutId)) return false;
    if (!catalog) return c.asOf === undefined;
    return typeof c.asOf === 'number' && Number.isSafeInteger(c.asOf) && c.asOf > 0 && c.asOf <= 253402300799999
      && (c.priority === 0 || c.priority === 1 || c.priority === 2) && Number.isSafeInteger(c.time);
  });
  const asOf = pos?.asOf ?? Date.now();
  const before = new Date(asOf).toISOString().slice(0, -1);
  return async (db: Prisma.TransactionClient, orgId: string) => {
    // Составной FK (турнир, ковёр) отсутствует. Отбрасываем несогласованные строки до LIMIT.
    const visible = Prisma.sql`
      FROM "Bout" b
      JOIN "Event" e ON e.id = b."eventId"
      JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = e.id
      WHERE e."orgId" = ${orgId} AND e."publishedAt" IS NOT NULL
        AND (b."redAthleteId" = ${athleteId} OR b."blueAthleteId" = ${athleteId})
        ${catalog?.section ? boutFeedFiltersSql({ section: catalog.section }, orgId) : Prisma.empty}
    `;
    const rows = await db.$queryRaw<HistoryPosition[]>(catalog ? Prisma.sql`
      WITH ranked AS (
        SELECT b.id, ${publicRecordingSql(Prisma.sql`e."orgId"`)} AS recorded,
          CASE WHEN b."endedAt" <= ${before}::timestamp THEN 2
               WHEN b."startedAt" <= ${before}::timestamp THEN 0
               ELSE 1 END AS priority,
          COALESCE(CASE WHEN b."endedAt" <= ${before}::timestamp THEN -EXTRACT(EPOCH FROM b."endedAt")
                        ELSE EXTRACT(EPOCH FROM COALESCE(b."scheduledAt", e."startsOn")) END * 1000,
                   9007199254740991)::double precision AS time
        ${visible}
      )
      SELECT * FROM ranked
      ${pos ? Prisma.sql`WHERE (priority, time, id) > (${pos.priority}, ${pos.time}, ${pos.boutId})` : Prisma.empty}
      ORDER BY priority, time, id LIMIT ${query.limit + 1}
    ` : Prisma.sql`
      SELECT b.id ${visible}
      ${pos ? Prisma.sql`AND b.id > ${pos.boutId}` : Prisma.empty}
      ORDER BY b.id LIMIT ${query.limit + 1}
    `);
    return toCursorPage(rows, query.limit, ({ id, priority, time }) => ({
      eventId, athleteId, boutId: id, ...(catalog && { section: catalog.section, asOf, priority, time }),
    }));
  };
}
