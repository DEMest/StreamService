import { BadRequestException } from '@nestjs/common';
import { CatalogCache } from './catalog-cache';
import { CatalogSource, ExternalEvent, sourceId, uniqueEvents } from './catalog-source';
import { CatalogCoverageDto } from './catalog.dto';
import { contains, countryCode, discipline, ageLabel, isDay, latin } from './catalog-text';
import { knownCity } from './city-directory';
import { CatalogQuery, needsRoster, WorldCard } from './local-events';

export function checkPeriod(q: CatalogQuery) {
  if ([q.from, q.to].some(d => d !== undefined && (!isDay(d) || d < '1896-01-01' || d > '2100-12-31'))
      || (q.from && q.to && q.from > q.to)) throw new BadRequestException('Проверьте даты турнира');
}

export function coverageOf(sources: CatalogSource[]): CatalogCoverageDto {
  return { enabled: ['local', ...sources.filter(s => s.enabled).map(s => s.name)], unavailable: [] };
}

function yearsFor(q: CatalogQuery, source: CatalogSource, cache: CatalogCache) {
  const now = new Date().getUTCFullYear();
  const year = q.year || Number(q.q?.match(/(?:^|\s)((?:18|19|20)\d{2})(?:\s|$)/)?.[1]);
  const start = year || Number(q.from?.slice(0, 4));
  const end = year || Number(q.to?.slice(0, 4));
  const history = source.name === 'historical';
  const low = history ? 1896 : 2014;
  const high = history ? now : now + 5;
  const years = new Set<number>();
  // Запрашиваем только выбранные годы. Для «всё время» используем ещё
  // доступную часть восстанавливаемого индекса, без обхода архива.
  if (start && end && end - start <= 2) {
    for (let y = start; y <= end; y++) years.add(y);
  } else {
    if (start) years.add(start);
    if (end) years.add(end);
    if (!history || q.source === 'historical') {
      years.add(now);
      if (!history && (!q.period || ['all', 'upcoming'].includes(q.period))) years.add(now + 1);
      if (q.period === 'past' || q.mode === 'archive') years.add(now - 1);
    }
    for (const key of cache.keys(`${source.name}:calendar:`)) years.add(Number(key.split(':').pop()));
  }
  return [...years].filter(y => y >= low && y <= high && (!start || y >= start) && (!end || y <= end)).sort();
}

export async function calendar(
  sources: CatalogSource[], cache: CatalogCache, q: CatalogQuery, searchPage: number,
) {
  const coverage = coverageOf(sources);
  const items = new Map<string, ExternalEvent>();
  const extra = new Set<string>();
  let more = false;
  if (!q.broadcast && !q.recordings && !q.subscriptions && !needsRoster(q)) {
    await Promise.all(sources.map(async source => {
      if (!source.enabled || (q.source && q.source !== source.name)) return;
      const years = yearsFor(q, source, cache);
      const loaded: number[] = [];
      const search = latin(q.q ?? '');
      const [calendars, running, results] = await Promise.all([
        Promise.all(years.map(year => source.calendar(year).then(rows => {
          loaded.push(year);
          return rows;
        }).catch(() => undefined))),
        source.running && q.period !== 'past' ? source.running().catch(() => undefined) : [],
        source.searchEvents && search.length >= 2 && /[a-z]/i.test(search)
          ? source.searchEvents(search, searchPage).catch(() => undefined) : { items: [], more: false },
      ]);
      if (calendars.some(c => !c) || !running || !results) coverage.unavailable.push(source.name);
      const key = source.name === 'uww' ? 'years' : 'historicalYears';
      coverage[key] = loaded.sort();
      const indexed = uniqueEvents([...(calendars.flatMap(c => c ?? [])), ...(running ?? [])]);
      for (const event of indexed) items.set(sourceId(event), event);
      const known = new Set(indexed.map(e => e.externalId));
      for (const event of uniqueEvents(results?.items ?? [])) {
        if (known.has(event.externalId)) continue;
        items.set(sourceId(event), { ...event, active: false });
        extra.add(sourceId(event));
      }
      more ||= Boolean(results?.more);
    }));
  }
  if (more) coverage.partial = true;
  return { coverage, items, extra, more };
}

export function externalCard(event: ExternalEvent): WorldCard {
  const { title, sport, startsOn, endsOn, city, timeZone, disciplines, ageGroups, country, countryCode } = event;
  const id = sourceId(event);
  return {
    id, title, sport, startsOn, endsOn, timeZone: timeZone ?? null, city: city ?? null,
    level: 'international', address: null, regionCode: null, birthYearFrom: null, birthYearTo: null,
    posterUrl: null, status: 'waiting', isLive: false, subscribed: false, venues: [],
    catalog: {
      source: event.source, externalRef: id, marker: 'upcoming', calendarNow: false,
      country, countryCode, disciplines, ageGroups, participantCount: event.participantCount,
      venueCount: 0, liveCount: 0, recordingCount: 0, boutCount: 0, finishedCount: 0,
    },
  };
}

export function eventDay(now: Date, zone?: string | null) {
  if (zone) {
    try { return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(now); }
    catch { /* У старой карточки может не быть корректного часового пояса. */ }
  }
  return now.toISOString().slice(0, 10);
}

const union = (...groups: string[][]) => [...new Set(groups.flat())];

export function combineEvent(item: WorldCard, remote: ExternalEvent | undefined, today: string, detail = false) {
  const c = item.catalog;
  if (remote) {
    c.externalRef = sourceId(remote);
    c.countryCode ??= remote.countryCode;
    c.country ??= remote.country;
    c.disciplines = union(c.disciplines, remote.disciplines);
    c.ageGroups = union(c.ageGroups, remote.ageGroups);
    c.participantCount = remote.participantCount ?? c.participantCount;
    if (detail) {
      c.officialUrl = remote.officialUrl;
      c.scheduleUrl = remote.scheduleUrl;
      c.resultsUrl = remote.resultsUrl;
      c.categories = remote.categories;
    }
    item.city ||= remote.city;
    item.timeZone ||= remote.timeZone;
    if (item.datesPending) {
      item.startsOn = remote.startsOn;
      item.endsOn = remote.endsOn;
      delete item.datesPending;
    }
  }
  const done = item.status === 'finished';
  const active = item.isLive || Boolean(remote?.active && !done);
  const earlier = !item.datesPending && item.endsOn < today;
  if (c.source !== 'local') {
    item.isLive = active;
    item.status = active ? 'live' : earlier ? 'finished' : 'waiting';
  }
  c.marker = c.liveCount ? 'broadcasting' : active ? 'live' : done || earlier ? 'finished' : 'upcoming';
  c.calendarNow = !item.datesPending && !active && !done && !earlier && item.startsOn <= today;
  return item;
}

export function matchesEvent(item: WorldCard, q: CatalogQuery, today: string, nameMatch: boolean, remote?: ExternalEvent) {
  const { catalog: c, startsOn: start, endsOn: end } = item;
  const live = c.marker === 'live' || c.marker === 'broadcasting';
  const upcoming = c.marker === 'upcoming' && !c.calendarNow;
  if (q.source && c.source !== q.source && !c.externalRef?.startsWith(q.source + ':')) return false;
  if (q.broadcast && !c.liveCount || q.recordings && !c.recordingCount || q.subscriptions && !item.subscribed) return false;
  if (q.mode === 'live' && !live || q.mode === 'upcoming' && !upcoming || q.mode === 'archive' && c.marker !== 'finished') return false;
  if (q.state && item.status !== q.state) return false;
  if (q.period === 'now' && !live || q.period === 'past' && c.marker !== 'finished' || q.period === 'upcoming' && !upcoming) return false;
  if (item.datesPending && (q.from || q.to || q.year || ['today', 'month'].includes(q.period))) return false;
  if (q.period === 'today' && (end < today || start > today)) return false;
  if (q.period === 'month' && (end.slice(0, 7) < today.slice(0, 7) || start.slice(0, 7) > today.slice(0, 7))) return false;
  if (q.from && end < q.from || q.to && start > q.to) return false;
  if (q.year && (end < `${q.year}-01-01` || start > `${q.year}-12-31`)) return false;
  if (q.regionCode?.trim() && q.regionCode.trim().toUpperCase() !== item.regionCode?.toUpperCase()) return false;
  if (q.level && q.level !== item.level) return false;
  const aliases = q.city || q.q ? knownCity(c.countryCode, item.city)?.aliases ?? [] : [];
  if (q.city && !contains(q.city, item.city, ...aliases)) return false;
  if (q.country && !(countryCode(q.country) && countryCode(q.country) === c.countryCode) && !contains(q.country, c.country)) return false;
  if (q.sport && !contains(q.sport, item.sport, ...c.disciplines)) return false;
  if (q.discipline && !contains(discipline(q.discipline), ...c.disciplines, item.sport)) return false;
  if (q.ageGroup && !contains(ageLabel(q.ageGroup), ...c.ageGroups)) return false;
  if (!q.q?.trim() || nameMatch) return true;
  return contains(q.q, item.title, remote?.title, item.city, remote?.city, ...aliases, c.country, c.countryCode, item.sport,
    ...c.disciplines, ...c.ageGroups, ...(!item.datesPending ? [start, end] : []));
}
