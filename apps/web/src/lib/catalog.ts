import type { ApiSchemas } from './api';
import type { operations } from './api-schema';
import { tournamentDates } from './tournament';

export type CatalogEvent = ApiSchemas['EventFeedCardDto'];
export type CatalogInfo = ApiSchemas['CatalogEventDto'];
export type EventQuery = NonNullable<operations['eventFeedListEvents']['parameters']['query']>;
export type AthleteQuery = NonNullable<operations['athleteCatalogList']['parameters']['query']>;
export type CatalogKind = 'events' | 'athletes' | 'map';

export const markerText = {
  broadcasting: 'В эфире', live: 'Идёт сейчас', upcoming: 'Предстоит', finished: 'Завершён', calendar: 'По календарю',
};

export function markerType(info: Pick<CatalogInfo, 'marker' | 'calendarNow'>) {
  return info.calendarNow ? 'calendar' : info.marker;
}

// App Router передаёт разделители внешних ключей как %3A. Остальные
// escape-последовательности не раскрываем, они не входят в формат ключа.
export const catalogRouteId = (segment: string) => segment.replace(/%3A/gi, ':');

export const eventPath = (id: string) => `/events/${encodeURIComponent(id)}`;
export const athletePath = (id: string) => `/athletes/${encodeURIComponent(id)}`;

const rounds: Record<string, string> = {
  'Final 1-2': 'Финал', 'Final 3-5': 'За бронзу', Repechage: 'Утешительные схватки',
  'Qualif.': 'Квалификация', '1/2 Final': 'Полуфинал', '1/4 Final': 'Четвертьфинал',
  '1/8 Final': '1/8 финала', '1/16 Final': '1/16 финала', '1/32 Final': '1/32 финала',
};

export function stageLabel(stage?: string, compact = false) {
  if (!stage) return;
  const fraction = compact && /^(1\/\d+) Final$/.exec(stage);
  if (fraction) return `${fraction[1]} финала`;
  return Object.hasOwn(rounds, stage) ? rounds[stage] : stage;
}

export function flag(code?: string) {
  return code && /^[A-Z]{2}$/.test(code)
    ? String.fromCodePoint(...Array.from(code, c => 0x1f1e6 + c.charCodeAt(0) - 65)) : '';
}

export function shortDates(event: CatalogEvent) {
  return tournamentDates({ ...event, plannedStartTime: null, plannedEndTime: null }).replace(` ${new Date().getUTCFullYear()} г.`, '');
}

export function noun(n: number, forms: [string, string, string]) {
  const x = n % 10;
  return `${n} ${forms[n % 100 >= 11 && n % 100 <= 14 ? 2 : x === 1 ? 0 : x >= 2 && x <= 4 ? 1 : 2]}`;
}

export function videoLink(event: CatalogEvent) {
  const path = eventPath(event.id);
  if (event.catalog?.liveCount) return `${path}?tab=broadcasts&venueNumber=${event.catalog.firstLiveVenue}`;
  if (event.catalog?.firstRecordingBoutId) return `${path}?boutId=${encodeURIComponent(event.catalog.firstRecordingBoutId)}`;
}

export function mapLink(event: CatalogEvent) {
  const c = event.catalog;
  if (c?.lat == null || c.lng == null) return;
  const params = new URLSearchParams({ event: event.id, lat: String(c.lat), lng: String(c.lng) });
  if (c.cityLevel) params.set('place', 'city');
  if (c.source !== 'local' && !event.datesPending) params.set('year', event.startsOn.slice(0, 4));
  return `/map?${params}`;
}

const shared = ['q', 'source', 'country', 'sport', 'discipline', 'ageGroup', 'recordings'];
const calendar = ['city', 'period', 'year', 'from', 'to', 'regionCode', 'level', 'broadcast'];
const allowed = {
  athletes: [...shared, 'weightClass'],
  events: [...shared, ...calendar, 'subscriptions', 'sort', 'lastName', 'weightClass', 'birthYear'],
  map: [...shared, ...calendar, 'birthYearFrom', 'birthYearTo'],
};

// Не переносим в API посторонние параметры страницы, включая cursor и координаты перехода.
export function catalogParams(input: Pick<URLSearchParams, 'get'>, kind: CatalogKind) {
  const query = new URLSearchParams();
  for (const key of allowed[kind]) {
    const value = input.get(key)?.trim();
    if (value) query.set(key, value);
  }
  return query;
}

export function catalogPath(pathname: string, params: URLSearchParams) {
  return params.size ? `${pathname}?${params}` : pathname;
}

export function paramsFromForm(form: HTMLFormElement) {
  const params = new URLSearchParams();
  new FormData(form).forEach((value, key) => {
    if (typeof value === 'string' && value.trim()) params.set(key, value.trim());
  });
  return params;
}

type Coverage = ApiSchemas['CatalogCoverageDto'];

export function pageCoverage(pages?: { coverage?: Coverage }[]): Coverage | undefined {
  const first = pages?.[0]?.coverage;
  if (!first || !pages || pages.length === 1) return first;
  const unavailable = new Set(pages.flatMap(page => page.coverage?.unavailable ?? []));
  return { ...first, unavailable: Array.from(unavailable) };
}

export function uniqueItems<T extends { id: string }>(pages?: { items: T[] }[]) {
  return Array.from(new Map(pages?.flatMap(page => page.items.map(item => [item.id, item] as const))).values());
}
