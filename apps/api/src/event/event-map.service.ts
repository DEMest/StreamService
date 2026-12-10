import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventMapDto, EventMapPointDto, EventMapQueryDto } from './event-map.dto';
import { eventStatus, eventStatusWhereSql } from './event-status';
import { publicEventWhereSql } from './event-visibility';
import { foldFeedText } from './feed-search-text';

const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_EVENTS = 2000;
const MAX_MERCATOR_LAT = 85.05112878;

type MapRow = Omit<EventMapPointDto, 'status'> & { startedAt: Date | null; endedAt: Date | null };

@Injectable()
export class EventMapService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: EventMapQueryDto): Promise<EventMapDto> {
    const rows = await this.prisma.$queryRaw<MapRow[]>(mapRows(query));
    const groups = new Map<string, EventMapPointDto[]>();
    const points: EventMapPointDto[] = [];
    const clusters: EventMapDto['clusters'] = [];
    for (const { startedAt, endedAt, ...row } of rows.slice(0, MAX_EVENTS)) {
      const point = { ...row, status: eventStatus({ startedAt, endedAt }) };
      if (query.zoom >= 18) {
        points.push(point);
        continue;
      }
      const cell = mapCell(point, query.zoom);
      const group = groups.get(cell);
      if (group) group.push(point);
      else groups.set(cell, [point]);
    }
    for (const group of groups.values()) {
      if (group.length === 1) {
        points.push(group[0]);
        continue;
      }
      const position = group.reduce(
        (sum, point) => ({ lat: sum.lat + point.lat, lng: sum.lng + point.lng }), { lat: 0, lng: 0 },
      );
      clusters.push({ count: group.length, lat: position.lat / group.length, lng: position.lng / group.length });
    }
    return { points, clusters, truncated: rows.length > MAX_EVENTS };
  }
}

function mapCell({ lat, lng }: EventMapPointDto, zoom: number): string {
  // 64-px ячейки Web Mercator привязаны к миру, чтобы не сдвигаться при панорамировании.
  const cells = 4 * 2 ** zoom;
  const sin = Math.sin(Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI / 180);
  const x = Math.floor((lng + 180) / 360 * cells);
  const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * cells);
  return `${Math.min(cells - 1, x)}:${Math.max(0, Math.min(cells - 1, y))}`;
}

function mapRows(query: EventMapQueryDto): Prisma.Sql {
  const [west, south, east, north] = query.bbox.split(',').map(Number);
  if (Math.abs(west) > 180 || Math.abs(east) > 180 || south < -90 || north > 90 || south >= north || west === east) {
    throw new BadRequestException('Укажите допустимые границы карты');
  }
  const { birthYearFrom, birthYearTo, state } = query;
  if (birthYearFrom !== undefined && birthYearTo !== undefined && birthYearFrom > birthYearTo) {
    throw new BadRequestException('Начальный год рождения позже конечного');
  }
  const recent = new Date(Date.now() - RECENT_MS);
  const where: Prisma.Sql[] = [
    publicEventWhereSql,
    Prisma.sql`e.lat BETWEEN ${south} AND ${north}`,
    west < east ? Prisma.sql`e.lng BETWEEN ${west} AND ${east}`
      : Prisma.sql`(e.lng BETWEEN ${west} AND 180 OR e.lng BETWEEN -180 AND ${east})`,
    Prisma.sql`(e."endedAt" IS NULL OR e."endedAt" >= ${recent})`,
  ];
  if (state) where.push(eventStatusWhereSql[state]);
  const sport = query.sport?.trim();
  if (sport) where.push(Prisma.sql`${foldFeedText(Prisma.sql`e.sport`)} = ${foldFeedText(Prisma.sql`${sport}`)}`);
  const region = query.regionCode?.trim();
  if (region) {
    where.push(Prisma.sql`${foldFeedText(Prisma.sql`e."regionCode"`)} = ${foldFeedText(Prisma.sql`${region}`)}`);
  }
  if (birthYearFrom !== undefined || birthYearTo !== undefined) {
    where.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "Bout" b
      JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
      JOIN "Athlete" a ON a.id IN (b."redAthleteId", b."blueAthleteId") AND a."orgId" = e."orgId"
      WHERE b."eventId" = e.id AND a."birthYear" BETWEEN ${birthYearFrom ?? 1900} AND ${birthYearTo ?? 2100}
    )`);
  }

  return Prisma.sql`
    SELECT e.id, e.title, e.level, e.lat, e.lng, e."startedAt", e."endedAt"
    FROM "Event" e JOIN "Organization" o ON o.id = e."orgId"
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY e."endedAt" IS NOT NULL, e."startedAt" IS NULL, e."startsOn" DESC, e.id
    LIMIT ${MAX_EVENTS + 1}
  `;
}
