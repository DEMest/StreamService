import { Prisma } from '@prisma/client';
import type { BoutFeedQueryDto, BoutFilterQueryDto } from './event-feed.dto';
import { foldFeedText } from './feed-search-text';

export function eventBoutsSql(eventId: string): Prisma.Sql {
  return Prisma.sql`
    FROM "Bout" b
    JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
    WHERE b."eventId" = ${eventId}
  `;
}

function boutConditions({ venueNumber, weightClass }: BoutFilterQueryDto): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (venueNumber !== undefined) conditions.push(Prisma.sql`v.number = ${venueNumber}`);
  const weight = weightClass?.trim();
  if (weight) {
    conditions.push(Prisma.sql`
      ${foldFeedText(Prisma.sql`b."weightClass"`)} = ${foldFeedText(Prisma.sql`${weight}`)}
    `);
  }
  return conditions;
}

export function athleteConditions({ q, school, birthYear, athleteId }: BoutFilterQueryDto): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  const surname = q?.trim();
  const schoolName = school?.trim();
  if (surname) {
    conditions.push(Prisma.sql`
      strpos(${foldFeedText(Prisma.sql`a."lastName"`)}, ${foldFeedText(Prisma.sql`${surname}`)}) > 0
    `);
  }
  if (schoolName) {
    conditions.push(Prisma.sql`${foldFeedText(Prisma.sql`a.school`)} = ${foldFeedText(Prisma.sql`${schoolName}`)}`);
  }
  if (birthYear !== undefined) conditions.push(Prisma.sql`a."birthYear" = ${birthYear}`);
  if (athleteId) conditions.push(Prisma.sql`a.id = ${athleteId}`);
  return conditions;
}

export function boutFeedFiltersSql(filters: Omit<BoutFeedQueryDto, 'limit' | 'cursor'>, orgId: string): Prisma.Sql {
  const bouts = boutConditions(filters);
  if (filters.boutId) bouts.push(Prisma.sql`b.id = ${filters.boutId}`);
  const athletes = athleteConditions(filters);
  if (athletes.length) {
    bouts.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "Athlete" a
      WHERE a.id IN (b."redAthleteId", b."blueAthleteId") AND a."orgId" = ${orgId}
        AND ${Prisma.join(athletes, ' AND ')}
    )`);
  }
  return bouts.length ? Prisma.sql`AND ${Prisma.join(bouts, ' AND ')}` : Prisma.empty;
}

export function athleteInEventBoutsSql(eventId: string, filters: BoutFilterQueryDto = {}): Prisma.Sql {
  const conditions = [
    Prisma.sql`a.id IN (b."redAthleteId", b."blueAthleteId")`,
    ...boutConditions(filters),
  ];
  return Prisma.sql`EXISTS (SELECT 1 ${eventBoutsSql(eventId)} AND ${Prisma.join(conditions, ' AND ')})`;
}
