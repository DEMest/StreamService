import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CursorPage, CursorQueryDto, decodeCursor } from '../common/api/cursor';
import { BoutCardDto, EVENT_ID_PATTERN } from './event-feed.dto';
import { EventPartnerDto } from './event-partner.dto';
import { publicEventWhereSql } from './event-visibility';
import { foldFeedText } from './feed-search-text';

const repeated = () => Transform(({ value }) => Array.isArray(value) ? value : [value]);

export class GlobalBoutsQuery extends CursorQueryDto {
  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @repeated() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(100, { each: true })
  sport?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @repeated() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(80, { each: true })
  regionCode?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @repeated() @ArrayMaxSize(150) @Matches(/^(19|20)\d{2}$/, { each: true })
  birthYear?: string[];
}

export class GlobalBoutDto extends BoutCardDto {
  @ApiProperty() eventId: string;
  @ApiProperty() title: string;
  @ApiProperty() sport: string;
  @ApiProperty({ type: EventPartnerDto, nullable: true }) partner: EventPartnerDto | null;
}

export class GlobalBoutsPage extends CursorPage(GlobalBoutDto) {}

export interface Position { id: string; tier: number; stamp: number }

// После закрытия турнира в протоколе могут остаться незавершённые пары.
// Исключаем их до сортировки и пагинации, в том числе из вариантов фильтров.
const visibleBout = Prisma.sql`${publicEventWhereSql} AND (e."endedAt" IS NULL OR b."endedAt" IS NOT NULL)`;

export function globalPageSql(query: GlobalBoutsQuery) {
  const pos = query.cursor === undefined ? null : decodeCursor(query.cursor, (value): value is Position => {
    const p = value as Position;
    return !!p && typeof p.id === 'string' && EVENT_ID_PATTERN.test(p.id)
      && [0, 1, 2].includes(p.tier) && Number.isSafeInteger(p.stamp);
  });
  const where = [visibleBout];
  for (const [field, values] of [
    [Prisma.sql`e.sport`, query.sport], [Prisma.sql`e."regionCode"`, query.regionCode],
  ] as const) {
    if (values?.length) where.push(Prisma.sql`${foldFeedText(field)} IN
      (${Prisma.join(values.map(v => foldFeedText(Prisma.sql`${v.trim()}::text`)))})`);
  }
  const years = query.birthYear?.map(Number);
  const term = query.q?.trim();
  if (years?.length || term) {
    const needle = foldFeedText(Prisma.sql`${term ?? ''}::text`);
    const match = Prisma.sql`strpos(${foldFeedText(Prisma.sql`concat_ws(' ', a."firstName", a."lastName", a.school)`)}, ${needle}) > 0`;
    const title = Prisma.sql`strpos(${foldFeedText(Prisma.sql`e.title`)}, ${needle}) > 0`;
    where.push(Prisma.sql`(
      ${term && !years?.length ? Prisma.sql`${title} OR` : Prisma.empty}
      EXISTS (SELECT 1 FROM "Athlete" a WHERE a."orgId" = e."orgId"
        AND a.id IN (b."redAthleteId", b."blueAthleteId")
        ${years?.length ? Prisma.sql`AND a."birthYear" IN (${Prisma.join(years)})` : Prisma.empty}
        ${term ? Prisma.sql`AND (${title} OR ${match})` : Prisma.empty})
    )`);
  }
  // Единый возрастающий ключ: новые эфиры, ближайшие встречи, свежие результаты.
  return Prisma.sql`
    SELECT id, tier, stamp FROM (
      SELECT b.id, CASE WHEN b."endedAt" IS NOT NULL THEN 2 WHEN b."startedAt" IS NULL THEN 1 ELSE 0 END tier,
        COALESCE(EXTRACT(EPOCH FROM COALESCE(b."endedAt", b."startedAt", b."scheduledAt"))
          * CASE WHEN b."endedAt" IS NULL AND b."startedAt" IS NULL THEN 1000 ELSE -1000 END,
          8640000000000000)::float8 stamp
      FROM "Bout" b JOIN "Event" e ON e.id = b."eventId"
      JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = e.id
      JOIN "Organization" o ON o.id = e."orgId"
      WHERE ${Prisma.join(where, ' AND ')}
    ) ranked
    ${pos ? Prisma.sql`WHERE (tier, stamp, id) > (${pos.tier}, ${pos.stamp}::float8, ${pos.id})` : Prisma.empty}
    ORDER BY tier, stamp, id LIMIT ${query.limit + 1}`;
}

export class GlobalFiltersDto {
  @ApiProperty({ type: [String] }) sports: string[];
  @ApiProperty({ type: [String] }) regionCodes: string[];
  @ApiProperty({ type: [Number] }) birthYears: number[];
}

export const globalFiltersSql = Prisma.sql`
  WITH visible AS (
    SELECT e.sport, e."regionCode", a."birthYear"
    FROM "Bout" b JOIN "Event" e ON e.id = b."eventId"
    JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = e.id
    JOIN "Organization" o ON o.id = e."orgId"
    LEFT JOIN "Athlete" a ON a."orgId" = e."orgId" AND a.id IN (b."redAthleteId", b."blueAthleteId")
    WHERE ${visibleBout}
  )
  SELECT ARRAY(SELECT DISTINCT sport FROM visible WHERE sport <> '' ORDER BY sport) AS sports,
    ARRAY(SELECT DISTINCT "regionCode" FROM visible WHERE "regionCode" <> '' ORDER BY 1) AS "regionCodes",
    ARRAY(SELECT DISTINCT "birthYear" FROM visible WHERE "birthYear" BETWEEN 1900 AND 2099 ORDER BY 1 DESC) AS "birthYears"
`;
