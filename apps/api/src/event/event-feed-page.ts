import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { decodeCursor } from '../common/api/cursor';
import { EVENT_ID_PATTERN, EventFeedQueryDto } from './event-feed.dto';
import { eventStatusWhereSql } from './event-status';
import { publicEventWhereSql } from './event-visibility';
import { foldFeedText } from './feed-search-text';

export interface EventFeedPosition {
  id: string;
  startsOn: Date;
  subscribed: boolean;
}

interface EventFeedCursor {
  id: string;
  startsOn: string;
  filtersKey?: string;
  subscribed?: boolean;
}

function readEventCursor(raw: string, filtersKey: string | undefined, personalized: boolean): EventFeedCursor {
  return decodeCursor(raw, (value): value is EventFeedCursor => {
    if (!value || typeof value !== 'object') return false;
    const cursor = value as Partial<EventFeedCursor>;
    if (typeof cursor.id !== 'string' || !EVENT_ID_PATTERN.test(cursor.id)
        || cursor.filtersKey !== filtersKey
        || (personalized ? typeof cursor.subscribed !== 'boolean' : cursor.subscribed !== undefined)
        || typeof cursor.startsOn !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(cursor.startsOn)) return false;
    const date = new Date(cursor.startsOn);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === cursor.startsOn;
  });
}

const statusFilter = {
  live: eventStatusWhereSql.live,
  archive: eventStatusWhereSql.finished,
  upcoming: eventStatusWhereSql.waiting,
};

function contains(column: Prisma.Sql, query: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`strpos(${foldFeedText(column)}, ${foldFeedText(query)}) > 0`;
}

export function eventFeedPage(
  query: EventFeedQueryDto, accountId?: string, subscribedOnly = false,
): { sql: Prisma.Sql; filtersKey?: string } {
  const { mode, birthYear } = query;
  const [q, sport, regionCode, lastName, weightClass] = [
    query.q, query.sport, query.regionCode, query.lastName, query.weightClass,
  ].map((value) => value?.trim() || undefined);
  const filters = [mode, q, sport, regionCode, lastName, weightClass, birthYear];
  if (accountId) filters.push(accountId, subscribedOnly ? 'subscribed' : 'all');
  const filtersKey = filters.some((value) => value !== undefined)
    ? createHash('sha256').update(JSON.stringify(filters)).digest('hex') : undefined;
  const cursor = query.cursor === undefined ? undefined : readEventCursor(query.cursor, filtersKey, Boolean(accountId));
  const ascending = mode === 'upcoming';
  // У турниров без даты используем тот же стабильный ключ, что и в ответе v1.
  const day = Prisma.sql`COALESCE(e."startsOn", e."createdAt"::date)`;

  const where: Prisma.Sql[] = [publicEventWhereSql];
  if (mode) where.push(statusFilter[mode]);
  const subscriptions = accountId ? Prisma.sql`
    LEFT JOIN "TournamentSubscription" s ON s."eventId" = e.id AND s."accountId" = ${accountId}
  ` : Prisma.empty;
  const subscribed = accountId ? Prisma.sql`(s."accountId" IS NOT NULL)` : Prisma.sql`FALSE`;
  if (subscribedOnly) where.push(subscribed);
  if (cursor) {
    const compare = ascending ? Prisma.sql`>` : Prisma.sql`<`;
    const afterDate = Prisma.sql`(${day} ${compare} ${cursor.startsOn}::date
      OR (${day} = ${cursor.startsOn}::date AND e.id > ${cursor.id}))`;
    where.push(accountId
      ? Prisma.sql`(${subscribed} < ${cursor.subscribed} OR
          (${subscribed} = ${cursor.subscribed} AND ${afterDate}))`
      : afterDate);
  }
  if (q) {
    const term = Prisma.sql`${q}`;
    where.push(Prisma.sql`(${contains(Prisma.sql`e.title`, term)} OR ${contains(Prisma.sql`e.city`, term)})`);
  }
  if (sport) where.push(Prisma.sql`${foldFeedText(Prisma.sql`e.sport`)} = ${foldFeedText(Prisma.sql`${sport}`)}`);
  if (regionCode) {
    where.push(Prisma.sql`${foldFeedText(Prisma.sql`e."regionCode"`)} = ${foldFeedText(Prisma.sql`${regionCode}`)}`);
  }
  if (lastName || birthYear !== undefined || weightClass) {
    const bouts = [Prisma.sql`b."eventId" = e.id`];
    if (weightClass) {
      bouts.push(Prisma.sql`${foldFeedText(Prisma.sql`b."weightClass"`)} = ${foldFeedText(Prisma.sql`${weightClass}`)}`);
    }
    if (lastName || birthYear !== undefined) {
      const athlete = [Prisma.sql`a."orgId" = e."orgId"`, Prisma.sql`a.id IN (b."redAthleteId", b."blueAthleteId")`];
      if (lastName) athlete.push(contains(Prisma.sql`a."lastName"`, Prisma.sql`${lastName}`));
      if (birthYear !== undefined) athlete.push(Prisma.sql`a."birthYear" = ${birthYear}`);
      bouts.push(Prisma.sql`EXISTS (SELECT 1 FROM "Athlete" a WHERE ${Prisma.join(athlete, ' AND ')})`);
    }
    where.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "Bout" b JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
      WHERE ${Prisma.join(bouts, ' AND ')}
    )`);
  }

  return {
    filtersKey,
    sql: Prisma.sql`
      SELECT e.id, ${day} AS "startsOn", ${subscribed} AS subscribed
      FROM "Event" e JOIN "Organization" o ON o.id = e."orgId"
      ${subscriptions}
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY ${accountId ? Prisma.sql`${subscribed} DESC,` : Prisma.empty}
        ${day} ${ascending ? Prisma.sql`ASC` : Prisma.sql`DESC`}, e.id ASC
      LIMIT ${query.limit + 1}
    `,
  };
}
