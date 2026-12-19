import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { decodeCursor, encodeCursor, toCursorPage } from '../common/api/cursor';
import type { EventDetailDto, EventFeedPageDto, EventFeedQueryDto } from '../event/event-feed.dto';
import { EventFeedService } from '../event/event-feed.service';
import { publicEventWhere } from '../event/event-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { calendar, checkPeriod, combineEvent, eventDay, externalCard, matchesEvent } from './calendar';
import { CatalogGeoService } from './catalog-geo.service';
import { CatalogCache } from './catalog-cache';
import { linkId } from './catalog-links';
import { filterKey } from './catalog-query';
import { CatalogSource, CATALOG_EVENT_ID, Reference, reference, sourceId } from './catalog-source';
import { CatalogProtocolDto, CatalogProtocolQueryDto } from './catalog.dto';
import { HistoricalSource } from './historical.source';
import { CatalogQuery, localEvents, WorldCard } from './local-events';
import { UwwSource } from './uww.source';

type Position = { key: string; page: number; after?: [number, number, number, string] };

function readPosition(raw: string, key: string) {
  return decodeCursor(raw, (value): value is Position => {
    const pos = value as Position;
    return pos?.key === key && Number.isSafeInteger(pos.page) && pos.page >= 1 && pos.page <= 10000
      && (pos.after === undefined || Array.isArray(pos.after) && pos.after.length === 4
        && pos.after.slice(0, 3).every(Number.isSafeInteger) && typeof pos.after[3] === 'string'
        && CATALOG_EVENT_ID.test(pos.after[3]));
  });
}

function order(item: WorldCard, sort: CatalogQuery['sort']): Position['after'] {
  const { marker, calendarNow } = item.catalog;
  const featured = !sort || sort === 'featured';
  const priority = !featured ? 0 : marker === 'broadcasting' ? 0 : marker === 'live' ? 1
    : calendarNow ? 2 : marker === 'finished' ? 5 : item.datesPending ? 4 : 3;
  const backwards = sort === 'recent' || featured && marker === 'finished';
  const day = Date.parse(backwards ? item.endsOn : item.startsOn);
  return [priority, backwards ? -day : day, item.subscribed ? 0 : 1, item.id];
}

function compare(a: Position['after'], b: Position['after']) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] > b[3] ? 1 : a[3] < b[3] ? -1 : 0);
}

// Первый турнир в группе на карте и главный результат афиши имеют один приоритет.
export function rankCatalog(items: WorldCard[], sort: CatalogQuery['sort'] = 'featured', cursor?: Position['after']) {
  return items.map(item => ({ item, after: order(item, sort) }))
    .filter(row => !cursor || compare(row.after, cursor) > 0)
    .sort((a, b) => compare(a.after, b.after));
}

function unavailable() {
  return new ServiceUnavailableException('Часть международных данных временно недоступна');
}

@Injectable()
export class CatalogService {
  private readonly sources: CatalogSource[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly feed: EventFeedService,
    private readonly cache: CatalogCache,
    private readonly geo: CatalogGeoService,
    uww: UwwSource,
    history: HistoricalSource,
  ) {
    this.sources = [uww, history];
  }

  async list(query: EventFeedQueryDto, accountId?: string): Promise<EventFeedPageDto> {
    const key = filterKey(query, accountId);
    const cursor = query.cursor ? readPosition(query.cursor, key) : undefined;
    const page = cursor?.page ?? 1;
    const { items, coverage, more } = await this.index(query, accountId, page);
    const sorted = rankCatalog(items, query.sort, cursor?.after);
    const result = toCursorPage(sorted, query.limit, ({ after }) => ({ key, page, after }));
    return {
      items: result.items.map(row => row.item), coverage,
      nextCursor: result.nextCursor ?? (more ? encodeCursor({ key, page: page + 1 }) : null),
    };
  }

  async index(query: CatalogQuery, accountId?: string, page = 1) {
    checkPeriod(query);
    const [local, remote] = await Promise.all([
      query.subscriptions && !accountId ? [] : localEvents(this.prisma, query, accountId),
      calendar(this.sources, this.cache, query, page),
    ]);
    const now = new Date();
    const days = new Map<string, string>();
    const dayIn = (zone = 'UTC') => {
      if (!days.has(zone)) days.set(zone, eventDay(now, zone));
      return days.get(zone);
    };
    const items: WorldCard[] = [];
    // Slug может измениться. Связь всегда определяется парой источник + ID.
    const byId = new Map([...remote.items.values()].map(e => [`${e.source}:${e.externalId}`, e]));
    const add = (item: WorldCard, matchesName = false) => {
      const ref = reference(item.catalog.externalRef ?? '', 'event');
      const key = ref && `${ref.source}:${ref.externalId}`;
      const event = byId.get(key);
      if (event) byId.delete(key);
      if (page > 1 && (!event || !remote.extra.has(sourceId(event)))) return;
      // Если связь впервые пришла из продолжения поиска, местная карточка
      // могла уже совпасть по своим данным в первой части выдачи.
      if (page > 1 && item.catalog.source === 'local') {
        const day = dayIn(item.timeZone ?? 'UTC');
        combineEvent(item, undefined, day);
        if (matchesEvent(item, query, day, matchesName)) return;
      }
      const today = dayIn(item.timeZone ?? event?.timeZone);
      combineEvent(item, event, today);
      if (matchesEvent(item, query, today, matchesName, event)) items.push(item);
    };
    for (const { item, matchesName } of local) {
      if (!remote.coverage.enabled.includes('uww')) delete item.catalog.externalRef;
      add(item, matchesName);
    }
    for (const event of byId.values()) add(externalCard(event));
    if (query.bbox) await this.geo.locate(items);
    return { items, coverage: remote.coverage, more: remote.more };
  }

  private async resolve(id: string) {
    const ref = reference(id, 'event');
    if (ref && !this.sources.some(s => s.name === ref.source && s.enabled)) {
      throw new NotFoundException('Турнир не найден');
    }
    const event = await this.prisma.event.findFirst({
      where: {
        ...publicEventWhere,
        ...(ref ? { catalogLink: { source: ref.source, externalId: ref.externalId } } : { id }),
      },
      select: { id: true, catalogLink: true },
    });
    if (!event && !ref) throw new NotFoundException('Турнир не найден');
    const external = event?.catalogLink ? reference(linkId(event.catalogLink), 'event') : ref;
    const source = this.sources.find(s => s.name === external?.source && s.enabled);
    return { localId: event?.id, external, source };
  }

  private async details(source: CatalogSource, ref: Reference) {
    try {
      return await source.event(ref);
    } catch {
      return undefined;
    }
  }

  async getEvent(id: string, accountId?: string): Promise<EventDetailDto> {
    const { localId, source, external } = await this.resolve(id);
    const [local, detail, full] = await Promise.all([
      localId && localEvents(this.prisma, {}, accountId, localId),
      localId && this.feed.getEvent(localId, accountId, true),
      source && this.details(source, external),
    ]);
    if (localId && !local?.length) throw new NotFoundException('Турнир не найден');
    const remote = full ?? source?.cachedEvent?.(external);
    if (!localId && !remote) throw unavailable();
    const item = localId ? local[0].item : externalCard(remote);
    const today = eventDay(new Date(), item.timeZone ?? remote?.timeZone);
    combineEvent(item, remote, today, true);
    if (!source) delete item.catalog.externalRef;
    if (source && !full) item.catalog.unavailable = true;
    await this.geo.locate([item]);
    return { ...item, partner: detail?.partner ?? null, multiviewLayout: detail?.multiviewLayout, venues: detail?.venues ?? [] };
  }

  async protocol(id: string, query: CatalogProtocolQueryDto): Promise<CatalogProtocolDto> {
    const { source, external } = await this.resolve(id);
    const { part, category } = query;
    if (!source?.[part]) throw new NotFoundException('Раздел недоступен');
    const event = await this.details(source, external);
    if (!event) throw unavailable();
    if (event.source === 'uww' && !event.categories?.some(c => c.id === category)) {
      throw new BadRequestException('Укажите категорию турнира');
    }
    try {
      if (part === 'participants') return { participants: await source.participants(event, category) };
      if (part === 'standings') return { standings: await source.standings(event, category) };
      return { matches: await source[part](event, category) };
    } catch {
      throw unavailable();
    }
  }
}
