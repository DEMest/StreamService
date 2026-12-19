import { Prisma } from '@prisma/client';
import { publicRecordingSql } from '../event/bout-feed-filters';
import { publicEventWhereSql } from '../event/event-visibility';
import { foldFeedText } from '../event/feed-search-text';
import type { PrismaService } from '../prisma/prisma.service';
import type { AthleteCardDto, AthleteCatalogQueryDto } from './athlete-catalog.dto';
import { nameMatchesSql } from './catalog-query';
import { sourceId } from './catalog-source';
import { ageLabel, categoryFilter, countryCode, countryName, discipline } from './catalog-text';

type Row = Pick<AthleteCardDto, 'firstName' | 'lastName' | 'id' | 'sports' | 'disciplines' | 'ageGroups'
  | 'weightClasses' | 'countryCode' | 'school' | 'hasRecordings'> & {
  entryId: string; hasPhoto: boolean; externalId: string | null; slug: string | null;
  wins: number; losses: number;
};

function includes(column: Prisma.Sql, value: string) {
  return Prisma.sql`strpos(${foldFeedText(column)}, ${foldFeedText(Prisma.sql`${value}`)}) > 0`;
}

function matchesCategory(field: 'discipline' | 'ageGroup', term: string) {
  const column = field === 'discipline' ? Prisma.sql`e.discipline` : Prisma.sql`e."ageGroup"`;
  const { label, codes } = categoryFilter(field, term);
  const choices = [includes(column, label)];
  if (label !== term) choices.push(includes(column, term));
  if (codes.length) choices.push(Prisma.sql`${foldFeedText(column)} IN (${Prisma.join(codes)})`);
  if (field === 'discipline') choices.push(includes(Prisma.sql`e.sport`, label));
  return Prisma.sql`(${Prisma.join(choices, ' OR ')})`;
}

export async function localAthletes(
  prisma: PrismaService, query: AthleteCatalogQueryDto, match: { after?: string; id?: string; refs?: string[] } = {},
) {
  const conditions = [publicEventWhereSql];
  const { after, id, refs } = match;
  if (id) conditions.push(Prisma.sql`a.id = ${id}`);
  if (after) conditions.push(Prisma.sql`a.id > ${after}`);
  if (refs) {
    if (!refs.length) return [];
    conditions.push(Prisma.sql`l."externalId" IN (${Prisma.join(refs)})`);
  }
  if (query.q?.trim()) conditions.push(nameMatchesSql(query.q));
  if (query.eventId) conditions.push(Prisma.sql`e.id = ${query.eventId}`);
  if (query.country?.trim()) conditions.push(Prisma.sql`a."countryCode" = ${countryCode(query.country) ?? ''}`);
  if (query.sport?.trim()) conditions.push(includes(Prisma.sql`e.sport`, query.sport.trim()));
  if (query.discipline?.trim()) conditions.push(matchesCategory('discipline', query.discipline.trim()));
  if (query.ageGroup?.trim()) conditions.push(matchesCategory('ageGroup', query.ageGroup.trim()));
  if (query.weightClass?.trim()) conditions.push(includes(Prisma.sql`b."weightClass"`, query.weightClass.trim()));
  const recorded = publicRecordingSql(Prisma.sql`e."orgId"`);
  if (query.recordings) conditions.push(recorded);
  if (query.source === 'uww') conditions.push(Prisma.sql`l."externalId" IS NOT NULL`);

  // Профиль появляется только через видимую схватку, а не через справочник
  // Студии. Год рождения и чужие связи не входят даже в проекцию выдачи.
  return prisma.$queryRaw<Row[]>`
    SELECT a.id, a."firstName", a."lastName", a.school, a."countryCode", a."photoPath" IS NOT NULL AS "hasPhoto",
      min(e.id) AS "entryId", l."externalId", l.slug,
      array_agg(DISTINCT e.sport ORDER BY e.sport) AS sports,
      array_remove(array_agg(DISTINCT e.discipline ORDER BY e.discipline), NULL) AS disciplines,
      array_remove(array_agg(DISTINCT e."ageGroup" ORDER BY e."ageGroup"), NULL) AS "ageGroups",
      array_remove(array_agg(DISTINCT b."weightClass" ORDER BY b."weightClass"), NULL) AS "weightClasses",
      bool_or(${recorded}) AS "hasRecordings",
      (count(*) FILTER (WHERE b."endedAt" IS NOT NULL AND (
        (a.id = b."redAthleteId" AND b.winner = 'red') OR (a.id = b."blueAthleteId" AND b.winner = 'blue')
      )))::int AS wins,
      (count(*) FILTER (WHERE b."endedAt" IS NOT NULL AND (
        (a.id = b."redAthleteId" AND b.winner = 'blue') OR (a.id = b."blueAthleteId" AND b.winner = 'red')
      )))::int AS losses
    FROM "Athlete" a
    JOIN "Bout" b ON a.id IN (b."redAthleteId", b."blueAthleteId")
    JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
    JOIN "Event" e ON e.id = b."eventId" AND e."orgId" = a."orgId"
    JOIN "Organization" o ON o.id = a."orgId"
    LEFT JOIN "AthleteCatalogLink" l ON l."athleteId" = a.id AND l.source = 'uww'
    WHERE ${Prisma.join(conditions, ' AND ')}
    GROUP BY a.id, l."externalId", l.slug
    ORDER BY a.id LIMIT ${query.limit + 1}`;
}

export function localCard(row: Row, enabled: boolean): AthleteCardDto {
  const { id, firstName, lastName, weightClasses, sports, hasRecordings, countryCode, externalId, slug } = row;
  return {
    id, firstName, lastName, source: 'local', weightClasses, sports, hasRecordings,
    disciplines: row.disciplines.map(discipline), ageGroups: row.ageGroups.map(ageLabel),
    school: row.school || undefined, countryCode: countryCode ?? undefined, country: countryName(countryCode),
    photoUrl: row.hasPhoto ? `/api/v1/public/events/${row.entryId}/athletes/${id}/photo` : undefined,
    externalRef: enabled && externalId ? sourceId({ source: 'uww', externalId, slug }) : undefined,
  };
}
