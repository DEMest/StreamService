export const SOURCES = ['local', 'uww', 'historical'] as const;
export type Source = typeof SOURCES[number];
export type ExternalSource = Exclude<Source, 'local'>;

export interface Reference {
  source: ExternalSource;
  externalId: string;
  // Подсказка для открытия публичной страницы без предварительного обхода календаря.
  slug: string;
}

export interface Category {
  id: string;
  label: string;
  entries?: number;
  matches?: number;
  bracket?: boolean;
}

export interface ExternalEvent extends Reference {
  title: string;
  startsOn: string;
  endsOn: string;
  city?: string;
  country?: string;
  countryCode?: string;
  sport: string;
  disciplines: string[];
  ageGroups: string[];
  active?: boolean;
  officialUrl: string;
  resultsUrl?: string;
  scheduleUrl?: string;
  timeZone?: string;
  categories?: Category[];
  participantCount?: number;
}

export interface Competitor {
  id?: string;
  firstName: string;
  lastName: string;
  country?: string;
  countryCode?: string;
  rank?: number;
  weightClass?: string;
  discipline?: string;
  ageGroup?: string;
}

export interface ProtocolMatch {
  number?: number;
  mat?: string;
  round?: string;
  roundOrder?: number;
  order?: number;
  weightClass?: string;
  red?: Competitor;
  blue?: Competitor;
  redScore?: number;
  blueScore?: number;
  winner?: 'red' | 'blue';
  victoryMethod?: string;
  durationSeconds?: number;
  scheduledAt?: string;
  finished: boolean;
}

export interface Standing {
  athlete: Competitor;
  place: number;
  weightClass?: string;
  wins?: number;
  losses?: number;
}

export interface Appearance {
  eventId?: string;
  title: string;
  startsOn: string;
  weightClass?: string;
  place?: number;
  matches: ProtocolMatch[];
}

export interface FederationAthlete extends Competitor {
  id: string;
  officialUrl: string;
  history?: Appearance[];
}

export interface SourcePage<T> {
  items: T[];
  more: boolean;
}

// У разных федераций различаются наборы публикуемых данных. Нет метода — нет раздела.
export interface CatalogSource {
  readonly name: ExternalSource;
  readonly enabled: boolean;
  calendar(year: number): Promise<ExternalEvent[]>;
  event(ref: Reference): Promise<ExternalEvent>;
  cachedEvent?(ref: Reference): ExternalEvent | undefined;
  running?(): Promise<ExternalEvent[]>;
  searchEvents?(q: string, page: number): Promise<SourcePage<ExternalEvent>>;
  athletes?(q: string, page: number, sport?: string): Promise<SourcePage<FederationAthlete>>;
  athlete?(ref: Reference): Promise<FederationAthlete>;
  participants?(event: ExternalEvent, category: string): Promise<Competitor[]>;
  matches?(event: ExternalEvent, category: string): Promise<ProtocolMatch[]>;
  schedule?(event: ExternalEvent, category: string): Promise<ProtocolMatch[]>;
  standings?(event: ExternalEvent, category: string): Promise<Standing[]>;
  // Источник должен подтвердить именно свежий счёт, а не только проведение турнира.
  liveScore?(event: ExternalEvent, matchId: string): Promise<{
    redScore: number; blueScore: number; remainingMs: number; observedAt: string;
  }>;
}

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const slug = '[a-z0-9][a-z0-9_-]{0,179}';
export const UWW_EVENT = new RegExp(`^uww:(${uuid}):(${slug})$`);
export const UWW_ATHLETE = new RegExp(`^uww:([0-9]{1,14}):(${slug})$`);
const historical = /^historical:([A-F0-9]{32}):(\d{4})$/;
export const CATALOG_EVENT_ID = new RegExp(`^(?:[A-Za-z0-9_-]{1,128}|uww:${uuid}:${slug}|historical:[A-F0-9]{32}:\\d{4})$`);
export const CATALOG_ATHLETE_ID = new RegExp(`^(?:[A-Za-z0-9_-]{1,128}|uww:[0-9]{1,14}:${slug})$`);

export function sourceId({ source, externalId, slug }: Reference): string {
  return `${source}:${externalId}:${slug}`;
}

export function reference(id: string, kind: 'event' | 'athlete'): Reference | undefined {
  const match = (kind === 'athlete' ? UWW_ATHLETE : UWW_EVENT).exec(id);
  if (match) return { source: 'uww', externalId: match[1], slug: match[2] };
  const old = kind === 'event' && historical.exec(id);
  if (old && +old[2] >= 1896 && +old[2] <= new Date().getUTCFullYear()) {
    return { source: 'historical', externalId: old[1], slug: old[2] };
  }
}

export function uniqueEvents(events: ExternalEvent[]) {
  return Array.from(new Map(events.map(event => [`${event.source}:${event.externalId}`, event])).values());
}
