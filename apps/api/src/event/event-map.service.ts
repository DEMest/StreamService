import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CatalogService, rankCatalog } from '../catalog/catalog.service';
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
      let missing = 0;
      const visible = items.filter(({ catalog: { lat, lng } }) => {
        if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          missing++;
          return false;
        }
        const inside = west < east ? lng >= west && lng <= east : lng >= west || lng <= east;
        return inside && lat >= south && lat <= north;
      });
      const points = rankCatalog(visible).map(({ item }) => {
        const { id, title, level, status, catalog, startsOn, datesPending, city } = item;
        const { lat, lng, marker, calendarNow, source, ageGroups, disciplines, cityLevel } = catalog;
        return {
          id, title, level, status, lat, lng, marker, calendarNow, source,
          startsOn: datesPending ? undefined : startsOn, city: city ?? undefined, cityLevel, ageGroups, disciplines,
        };
      });
      coverage.withoutCoordinates = missing;
      return { ...this.cluster(points, query.zoom, true), coverage };
    }

    const rows = await this.prisma.$queryRaw<MapRow[]>(mapRows(query));
    const visible = rows.slice(0, MAX_EVENTS).map(({ startedAt, endedAt, ...row }) =>
      ({ ...row, status: eventStatus({ startedAt, endedAt }) }));
    return { ...this.cluster(visible, query.zoom), truncated: rows.length > MAX_EVENTS };
  }

  private cluster(rows: EventMapPointDto[], zoom: number, world = false): EventMapDto {
    if (zoom >= 18) return { points: rows, clusters: [], truncated: false };
    const points: EventMapPointDto[] = [];
    const clusters: EventMapDto['clusters'] = [];
    for (const group of groupsAtZoom(rows, zoom, world)) {
      if (group.length === 1) {
        points.push(group[0]);
        continue;
      }
      if (!world) {
        const { lat, lng } = group.reduce(
          (sum, p) => ({ lat: sum.lat + p.lat, lng: sum.lng + p.lng }), { lat: 0, lng: 0 },
        );
        clusters.push({ count: group.length, lat: lat / group.length, lng: lng / group.length });
        continue;
      }
      const { id, lat, lng, marker, city } = group[0];
      const together = group.every(p => p.lat === lat && p.lng === lng);
      const cityLevel = together && group.every(p => p.cityLevel);
      // Центр города не указывает на конкретное здание. Раскрываем
      // совпадающие точки уже на городском масштабе.
      if (cityLevel && zoom >= 12) {
        for (const point of group) points.push(point);
        continue;
      }
      const broadcasting = group.filter(point => point.marker === 'broadcasting').length;
      clusters.push({
        count: group.length, lat, lng, marker, broadcasting,
        live: broadcasting + group.filter(p => p.marker === 'live').length,
        calendarNow: group.filter(p => p.calendarNow).length,
        firstEventId: together ? id : undefined, cityLevel: cityLevel || undefined,
        city: together && group.every(p => p.city === city) ? city : undefined,
      });
    }
    return { points, clusters, truncated: false };
  }
}

// Проекция Leaflet в пиксели. Для старого режима сохраняем разбиение на ячейки 64 × 64.
function project({ lat, lng }: EventMapPointDto, width: number) {
  const sin = Math.sin(Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI / 180);
  return {
    x: (lng + 180) / 360 * width,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * width,
  };
}

function groupsAtZoom(rows: EventMapPointDto[], zoom: number, world: boolean) {
  const width = 256 * 2 ** zoom;
  if (!world) {
    const cells = width / 64;
    const groups = new Map<string, EventMapPointDto[]>();
    for (const point of rows) {
      const { x, y } = project(point, width);
      const cell = `${Math.min(cells - 1, Math.floor(x / 64))}:${Math.max(0, Math.min(cells - 1, Math.floor(y / 64)))}`;
      if (!groups.has(cell)) groups.set(cell, []);
      groups.get(cell).push(point);
    }
    return groups.values();
  }

  // Границы ячеек не должны разрезать соседние значки. Ищем рядом с
  // первым (приоритетным) маркером, включая соседей за 180-м меридианом.
  // Центр в реальной точке не дрейфует и не склеивает цепочку городов.
  type Anchor = { x: number; y: number; points: EventMapPointDto[] };
  const columns = width / 128;
  const buckets = new Map<number, Anchor[]>();
  const groups: EventMapPointDto[][] = [];
  for (const point of rows) {
    const { x, y } = project(point, width);
    const col = Math.floor(x / 128) % columns;
    const row = Math.floor(y / 64);
    let closest: Anchor | undefined;
    let distance = Infinity;
    for (let r = row - 1; r <= row + 1; r++) {
      for (let c = col - 1; c <= col + 1; c++) {
        const key = r * columns + (c + columns) % columns;
        for (const candidate of buckets.get(key) ?? []) {
          const delta = Math.abs(x - candidate.x);
          const dx = Math.min(delta, width - delta);
          const dy = Math.abs(y - candidate.y);
          if (dx >= 84 || dy >= 48 || dx * dx + dy * dy >= distance) continue;
          closest = candidate;
          distance = dx * dx + dy * dy;
        }
      }
    }
    if (closest) closest.points.push(point);
    else {
      const key = row * columns + col;
      const points = [point];
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ x, y, points });
      groups.push(points);
    }
  }
  return groups;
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
