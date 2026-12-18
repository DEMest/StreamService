import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CatalogService } from '../catalog/catalog.service';
import { MARKERS } from '../catalog/catalog.dto';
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
  constructor(private readonly prisma: PrismaService, @Optional() private readonly catalog?: CatalogService) {}

  async list(query: EventMapQueryDto): Promise<EventMapDto> {
    if (query.catalog === 'world') {
      const { west, south, east, north } = bounds(query);
      const { items, coverage } = await this.catalog.index(query);
      const visible: EventMapPointDto[] = [];
      let missing = 0;
      for (const { id, title, level, status, catalog } of items) {
        const { lat, lng, marker, calendarNow } = catalog;
        if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          missing++;
          continue;
        }
        const inside = west < east ? lng >= west && lng <= east : lng >= west || lng <= east;
        if (inside && lat >= south && lat <= north) visible.push({ id, title, level, status, lat, lng, marker, calendarNow });
      }
      coverage.withoutCoordinates = missing;
      return { ...this.cluster(visible, query.zoom), coverage };
    }

    const rows = await this.prisma.$queryRaw<MapRow[]>(mapRows(query));
    const visible = rows.slice(0, MAX_EVENTS).map(({ startedAt, endedAt, ...row }) =>
      ({ ...row, status: eventStatus({ startedAt, endedAt }) }));
    return { ...this.cluster(visible, query.zoom), truncated: rows.length > MAX_EVENTS };
  }

  private cluster(rows: EventMapPointDto[], zoom: number): EventMapDto {
    const groups = new Map<string, EventMapPointDto[]>();
    const points: EventMapPointDto[] = [];
    const clusters: EventMapDto['clusters'] = [];
    for (const point of rows) {
      if (zoom >= 18) {
        points.push(point);
        continue;
      }
      const cell = mapCell(point, zoom);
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
      const marker = MARKERS.find(status => group.some(point => point.marker === status));
      const broadcasting = group.filter(point => point.marker === 'broadcasting').length;
      clusters.push({
        count: group.length, lat: position.lat / group.length, lng: position.lng / group.length,
        ...(marker && {
          marker, broadcasting, live: broadcasting + group.filter(p => p.marker === 'live').length,
          calendarNow: group.filter(p => p.calendarNow).length,
        }),
      });
    }
    return { points, clusters, truncated: false };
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

function bounds(query: EventMapQueryDto) {
  const [west, south, east, north] = query.bbox.split(',').map(Number);
  if (Math.abs(west) > 180 || Math.abs(east) > 180 || south < -90 || north > 90 || south >= north || west === east) {
    throw new BadRequestException('Укажите допустимые границы карты');
  }
  const { birthYearFrom, birthYearTo } = query;
  if (birthYearFrom !== undefined && birthYearTo !== undefined && birthYearFrom > birthYearTo) {
    throw new BadRequestException('Начальный год рождения позже конечного');
  }
  return { west, south, east, north };
}

function mapRows(query: EventMapQueryDto): Prisma.Sql {
  const { west, south, east, north } = bounds(query);
  const { birthYearFrom, birthYearTo, state } = query;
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
