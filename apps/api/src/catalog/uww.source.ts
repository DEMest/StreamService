import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CatalogCache, ttl } from './catalog-cache';
import { CatalogHttp } from './catalog-http';
import { contains, discipline } from './catalog-text';
import {
  CatalogSource, ExternalEvent, FederationAthlete, Reference, sourceId, SourcePage, UWW_ATHLETE, UWW_EVENT,
} from './catalog-source';
import { athleteHistory, parseList, uwwAthlete, uwwEvent, uwwMatch, uwwParticipant, uwwStanding } from './uww-data';
import { actionData, flight, pageField, ReadAction, readActions, tabModules } from './uww-page';

const LIMIT = 40;
const resultPage = z.object({
  items: z.array(z.unknown()), meta: z.object({ count: z.number().int().nonnegative() }),
  links: z.object({ next: z.string().nullish() }).optional(),
});

@Injectable()
export class UwwSource implements CatalogSource {
  readonly name = 'uww' as const;
  get enabled() { return process.env.CATALOG_UWW_ENABLED === 'true'; }

  constructor(private readonly http: CatalogHttp, private readonly cache: CatalogCache) {}

  private async rpc(method: 'event/calendar' | 'event/search' | 'athlete/search' | 'athlete/rankings' | 'event/running', data?: object) {
    if (!this.enabled) throw new Error('Источник выключен');
    const query = data ? '' : '?data=' + encodeURIComponent(JSON.stringify({ json: {} }));
    const response = await this.http.request('rpc', `/rpc/v1/${method}${query}`, data ? { json: data } : undefined);
    return JSON.parse(response)?.json as unknown;
  }

  calendar(year: number) {
    return this.cache.load(`uww:calendar:${year}`, ttl.calendar(year), async () => {
      const events = await this.rpc('event/calendar', { year });
      // Подтверждение проведения обновляется отдельно. Не хранить его на весь срок календаря.
      return parseList(events, uwwEvent).map(event => ({ ...event, active: false }));
    });
  }

  running() {
    return this.cache.load('uww:running', ttl.active(), async () =>
      parseList(await this.rpc('event/running'), uwwEvent).map(event => ({ ...event, active: true })));
  }

  private async search<T>(method: 'event/search' | 'athlete/search', query: string, page: number,
    parse: (value: unknown) => T | undefined): Promise<SourcePage<T>> {
    return this.cache.load(`uww:${method}:${page}:${query}`, ttl.search(), async () => {
      const result = resultPage.parse(await this.rpc(method, { query, limit: LIMIT, page }));
      return {
        items: parseList(result.items, parse),
        more: Boolean(result.items.length && (result.links?.next || result.meta.count > LIMIT * page)),
      };
    });
  }

  searchEvents(q: string, page: number) {
    return this.search('event/search', q, page, uwwEvent);
  }

  private ranking(sport: string, limit: number) {
    const season = new Date().getUTCFullYear();
    return this.cache.load(`uww:ranking:${season}:${sport}:${limit}`, ttl.athlete(), async () => {
      const data = await this.rpc('athlete/rankings', { sportGroup: 'olympic', sport, season, limit });
      return parseList(data, row => {
        const ranking = z.object({ athlete: z.unknown() }).safeParse(row).data;
        const athlete = uwwAthlete(ranking?.athlete, row);
        return athlete?.rank && athlete.discipline === discipline(sport) ? athlete : undefined;
      });
    });
  }

  async athletes(q: string, page: number, style?: string): Promise<SourcePage<FederationAthlete>> {
    if (q) return this.search('athlete/search', q, page, uwwAthlete);
    const sports = ['fs', 'gr', 'ww'].filter(s => !style || contains(discipline(style.trim()), discipline(s)));
    const end = page * LIMIT;
    // RPC задаёт глубину по каждому весу, а не номер страницы. Углубляем
    // выборку только при запросе продолжения. В нескольких весах оставляем
    // лучшее место, чтобы повторная запись не вытесняла другого спортсмена.
    for (const limit of [10, 40, 100]) {
      const rankings = (await Promise.all(sports.map(s => this.ranking(s, limit)))).flat();
      rankings.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
      const seen = new Set<string>();
      const sorted = rankings.filter(athlete => {
        if (seen.has(athlete.id)) return false;
        seen.add(athlete.id);
        return true;
      });
      const deeper = limit < 100 && rankings.some(item => item.rank >= limit);
      if (sorted.length >= end || !deeper) {
        return { items: sorted.slice(end - LIMIT, end), more: sorted.length > end || deeper };
      }
    }
    return { items: [], more: false };
  }

  private async site(path: string) {
    if (!this.enabled) throw new Error('Источник выключен');
    return flight(await this.http.request('site', path));
  }

  athlete(ref: Reference) {
    if (!UWW_ATHLETE.test(sourceId(ref))) throw new Error('Некорректный профиль');
    return this.cache.load(`athlete:${sourceId(ref)}`, ttl.athlete(), async () => {
      const data = await this.site(`/athletes/${ref.slug}`);
      const athlete = uwwAthlete(pageField(data, 'initialAthlete', '{'));
      if (!athlete || athlete.id !== sourceId(ref)) throw new Error('Профиль не подтверждён');
      return { ...athlete, history: athleteHistory(data) };
    });
  }

  private details(ref: Reference) {
    if (!UWW_EVENT.test(sourceId(ref))) throw new Error('Некорректный турнир');
    return this.cache.load(`event:${sourceId(ref)}`, ttl.active(), async () => {
      const data = await this.site(`/events/${ref.slug}`);
      const event = uwwEvent(pageField(data, 'event', '{"type":"node--event"'));
      if (!event || sourceId(event) !== sourceId(ref)) throw new Error('Турнир не подтверждён');
      return { event, modules: tabModules(data) };
    });
  }

  async event(ref: Reference) { return (await this.details(ref)).event; }

  cachedEvent(ref: Reference): ExternalEvent | undefined {
    if (!this.enabled) return;
    const matches = (item: ExternalEvent) => sourceId(item) === sourceId(ref);
    const running = this.cache.peek<ExternalEvent[]>('uww:running')?.find(matches);
    if (running) return running;
    for (const key of this.cache.keys('uww:calendar:')) {
      const item = this.cache.peek<ExternalEvent[]>(key)?.find(matches);
      if (item) return item;
    }
    for (const key of this.cache.keys('uww:event/search:')) {
      const item = this.cache.peek<SourcePage<ExternalEvent>>(key)?.items.find(matches);
      // Поиск живёт дольше, чем признак проведения.
      if (item) return { ...item, active: false };
    }
  }

  private async action(modules: string[], method: ReadAction): Promise<string> {
    // Имена файлов и идентификаторы действий зависят от сборки. Извлекаем только разрешённые чтения.
    for (const path of modules) {
      const actions = await this.cache.load(`uww:modules:${path}`, 86400, async () =>
        readActions(await this.http.request('site', path)));
      if (actions[method]) return actions[method];
    }
    throw new Error('Неизвестная версия протокола');
  }

  private async protocol<T>(event: ExternalEvent, group: string, method: ReadAction, parse: (item: unknown) => T | undefined) {
    if (!event.categories?.some(item => item.id === group)) throw new Error('Категория не найдена');
    const finished = event.endsOn < new Date().toISOString().slice(0, 10) && !event.active;
    const cacheFor = finished && method !== 'fetchUpcomingMatches' ? ttl.results() : ttl.active();
    const [competition, category] = group.split(':');
    const scope = method === 'fetchUpcomingMatches' ? competition : group;
    return this.cache.load(`uww:${event.externalId}:${scope}:${method}`, cacheFor, async () => {
      const { modules } = await this.details(event);
      const action = await this.action(modules, method);
      const args = method === 'fetchRanking' ? [category]
        : method === 'fetchUpcomingMatches' ? [competition] : [competition, category];
      const data = actionData(await this.http.request('site', `/events/${event.slug}`, args, action));
      if (method === 'fetchUpcomingMatches') {
        const { mats } = z.object({ mats: z.array(z.object({ matches: z.array(z.unknown()) })) }).parse(data);
        return parseList(mats.flatMap(mat => mat.matches), parse);
      }
      return parseList(data, parse);
    });
  }

  participants(event: ExternalEvent, category: string) {
    return this.protocol(event, category, 'fetchEntries', uwwParticipant);
  }

  matches(event: ExternalEvent, category: string) {
    return this.protocol(event, category, 'fetchMatches', uwwMatch);
  }

  schedule(event: ExternalEvent, category: string) {
    return this.protocol(event, category, 'fetchUpcomingMatches', uwwMatch);
  }

  standings(event: ExternalEvent, category: string) {
    return this.protocol(event, category, 'fetchRanking', uwwStanding);
  }
}
