import { Prisma } from '@prisma/client';
import { publicRecordingSql } from '../event/bout-feed-filters';
import type { EventFeedCardDto, EventFeedQueryDto } from '../event/event-feed.dto';
import { eventCardSelect, liveBouts, liveScores, toEventCard, venueMedia, venueSelect } from '../event/event-feed.service';
import type { EventMapQueryDto } from '../event/event-map.dto';
import { publicEventWhere, publicEventWhereSql } from '../event/event-visibility';
import { foldFeedText } from '../event/feed-search-text';
import type { PrismaService } from '../prisma/prisma.service';
import { linkId } from './catalog-links';
import { nameMatchesSql } from './catalog-query';
import { ageLabel, countryCode, countryName, discipline } from './catalog-text';
import type { CatalogEventDto } from './catalog.dto';

export type CatalogQuery = Partial<EventFeedQueryDto & EventMapQueryDto>;
export type WorldCard = EventFeedCardDto & { catalog: CatalogEventDto };

type Summary = {
  id: string;
  participantCount: number;
  boutCount: number;
  finishedCount: number;
  recordingCount: number;
  firstRecordingBoutId: string | null;
  matchesName: boolean;
  matchesFilters: boolean;
};

export function needsRoster(q: CatalogQuery) {
  return Boolean(q.birthYear || q.birthYearFrom || q.birthYearTo || q.lastName?.trim() || q.weightClass?.trim());
}

// Фамилия, год и вес относятся к одному участнику одной пары. Даже при
// испорченных FK чужой спортсмен не должен влиять на выдачу или счётчик.
function totals(query: CatalogQuery, id?: string) {
  const filters: Prisma.Sql[] = [];
  if (query.lastName?.trim()) filters.push(nameMatchesSql(query.lastName, true));
  if (query.birthYear) filters.push(Prisma.sql`a."birthYear" = ${query.birthYear}`);
  if (query.birthYearFrom) filters.push(Prisma.sql`a."birthYear" >= ${query.birthYearFrom}`);
  if (query.birthYearTo) filters.push(Prisma.sql`a."birthYear" <= ${query.birthYearTo}`);
  if (query.weightClass?.trim()) filters.push(Prisma.sql`
    ${foldFeedText(Prisma.sql`b."weightClass"`)} = ${foldFeedText(Prisma.sql`${query.weightClass.trim()}`)}`);
  return Prisma.sql`
    WITH visible AS MATERIALIZED (
      SELECT b.id, b."eventId", b."redAthleteId", b."blueAthleteId", b."weightClass", b."endedAt", e."orgId",
        ${publicRecordingSql(Prisma.sql`e."orgId"`)} AS recorded
      FROM "Bout" b
      JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
      JOIN "Event" e ON e.id = b."eventId"
      JOIN "Organization" o ON o.id = e."orgId"
      WHERE ${publicEventWhereSql} ${id ? Prisma.sql`AND e.id = ${id}` : Prisma.empty}
    )
    SELECT b."eventId" AS id, count(DISTINCT b.id)::int AS "boutCount",
      (count(DISTINCT b.id) FILTER (WHERE b."endedAt" IS NOT NULL))::int AS "finishedCount",
      (count(DISTINCT b.id) FILTER (WHERE b.recorded))::int AS "recordingCount",
      min(b.id) FILTER (WHERE b.recorded) AS "firstRecordingBoutId",
      count(DISTINCT a.id)::int AS "participantCount",
      ${query.q?.trim() ? Prisma.sql`bool_or(${nameMatchesSql(query.q)})` : Prisma.sql`false`} AS "matchesName",
      ${filters.length ? Prisma.sql`bool_or(${Prisma.join(filters, ' AND ')})` : Prisma.sql`true`} AS "matchesFilters"
    FROM visible b
    LEFT JOIN "Athlete" a ON a."orgId" = b."orgId" AND a.id IN (b."redAthleteId", b."blueAthleteId")
    GROUP BY b."eventId"`;
}

export async function localEvents(prisma: PrismaService, query: CatalogQuery, accountId?: string, id?: string) {
  const [events, counts] = await prisma.$transaction([
    prisma.event.findMany({
      where: { ...publicEventWhere, id, ...(query.subscriptions && { subscriptions: { some: { accountId } } }) },
      select: {
        ...eventCardSelect, catalogLink: true, discipline: true, ageGroup: true, lat: true, lng: true,
        venues: { orderBy: { number: 'asc' }, select: venueSelect },
        bouts: liveBouts,
        subscriptions: accountId ? { where: { accountId }, select: { accountId: true } } : false,
      },
    }),
    prisma.$queryRaw<Summary[]>(totals(query, id)),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const stats = new Map(counts.map(s => [s.id, s]));
  return events.flatMap(event => {
    const summary = stats.get(event.id);
    if (needsRoster(query) && !summary?.matchesFilters) return [];
    const card = toEventCard(event, Boolean(event.subscriptions?.length));
    const iso = countryCode(event.regionCode);
    const scores = liveScores(event, event.bouts, true);
    const media = event.venues.map(v => ({ number: v.number, ...venueMedia(v, event) }));
    const live = media.filter(v => v.hlsUrl);
    const preview = live[0] ?? media.find(v => v.thumbnailUrl);
    const item: WorldCard = {
      ...card,
      venues: card.isLive ? event.venues.map(({ id, name, number }) => ({
        id, name, number, liveBout: scores.get(id) ?? null,
      })) : [],
      catalog: {
        source: 'local', externalRef: linkId(event.catalogLink), countryCode: iso, country: countryName(iso),
        lat: event.lat ?? undefined, lng: event.lng ?? undefined,
        disciplines: event.discipline ? [discipline(event.discipline)] : [],
        ageGroups: event.ageGroup ? [ageLabel(event.ageGroup)] : [],
        participantCount: summary?.participantCount || undefined, venueCount: media.length, liveCount: live.length,
        firstLiveVenue: live[0]?.number, thumbnailUrl: preview?.thumbnailUrl, thumbnailQuad: preview?.quad ?? undefined,
        recordingCount: summary?.recordingCount ?? 0, firstRecordingBoutId: summary?.firstRecordingBoutId ?? undefined,
        boutCount: summary?.boutCount ?? 0, finishedCount: summary?.finishedCount ?? 0,
        marker: 'upcoming', calendarNow: false,
      },
    };
    return [{ item, matchesName: Boolean(summary?.matchesName) }];
  });
}
