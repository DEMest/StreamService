import { Injectable } from '@nestjs/common';
import { DomUtils, parseDocument } from 'htmlparser2';
import { CatalogCache, ttl } from './catalog-cache';
import { CatalogHttp } from './catalog-http';
import { CatalogSource, ExternalEvent, Reference, Standing } from './catalog-source';
import { ageLabel, countryCode, countryName, discipline, isDay } from './catalog-text';

const rows = (html: string) => DomUtils.getElementsByTagName('tr', parseDocument(html).children);
type Element = ReturnType<typeof rows>[number];
const cells = (row: Element) => row.children.filter((c): c is Element => 'name' in c && c.name === 'td');
const label = (cell: Element) => DomUtils.textContent(cell).replace(/\s+/g, ' ').trim().slice(0, 180);

export function historicalCalendar(html: string, year: number): ExternalEvent[] {
  const events: ExternalEvent[] = [];
  for (const row of rows(html)) {
    const id = row.attribs.id;
    if (!/^[A-F0-9]{32}$/.test(id) || !row.attribs.onclick?.includes(`wkid=${id}`)) continue;
    const [day, title, place, age, sport, total] = cells(row).map(label).filter(Boolean);
    const location = place?.match(/^(.+?)\s*\(([A-Z]{3})\)$/);
    if (!isDay(day) || !day.startsWith(`${year}-`) || !title) continue;
    const iso = countryCode(location?.[2]);
    events.push({
      source: 'historical', externalId: id, slug: String(year), title, startsOn: day, endsOn: day,
      city: location?.[1] ?? place, countryCode: iso, country: countryName(iso, location?.[2]),
      sport: 'Борьба', disciplines: sport ? [discipline(sport)] : [], ageGroups: age ? [ageLabel(age)] : [],
      participantCount: /^\(\d+\)$/.test(total) ? Number(total.slice(1, -1)) : undefined,
      officialUrl: `https://whatsmat.uww.org/daten.php?wkid=${id}`,
    });
  }
  if (!events.length && !/no (data|results|records)/i.test(html)) throw new Error('Нет календаря за этот год');
  return events;
}

export function historicMedals(html: string): Standing[] {
  const medals: Standing[] = [];
  for (const row of rows(html)) {
    const [weight, ...others] = cells(row);
    if (!weight || !DomUtils.getElementsByTagName('a', weight.children)[0]?.attribs.href?.includes('&gkl=')) continue;
    for (let i = 0; i < others.length; i += 2) {
      const link = DomUtils.getElementsByTagName('a', others[i].children)[0];
      if (!link || !/^daten\.php\?spid=[A-F0-9]{32}$/.test(link.attribs.href)) continue;
      const [lastName, firstName = ''] = label(link).split(/,\s*/, 2);
      const flag = DomUtils.getElementsByTagName('img', others[i + 1]?.children ?? [])[0];
      const iso = countryCode(flag?.attribs.alt);
      if (lastName) medals.push({
        place: Math.min(3, 1 + i / 2), weightClass: label(weight),
        athlete: { firstName, lastName, countryCode: iso, country: countryName(iso) },
      });
    }
  }
  return medals;
}

@Injectable()
export class HistoricalSource implements CatalogSource {
  readonly name = 'historical' as const;
  get enabled() { return process.env.CATALOG_HISTORICAL_ENABLED === 'true'; }

  constructor(private readonly http: CatalogHttp, private readonly cache: CatalogCache) {}

  calendar(year: number) {
    if (!this.enabled || year < 1896 || year > new Date().getUTCFullYear()) throw new Error('Год недоступен');
    return this.cache.load(`historical:calendar:${year}`, ttl.calendar(year), async () =>
      historicalCalendar(await this.http.request('history', `/daten.php?pid=&suchart=year&fjahr=${year}`), year));
  }

  async event(ref: Reference): Promise<ExternalEvent> {
    const item = (await this.calendar(Number(ref.slug))).find(e => e.externalId === ref.externalId);
    if (!item) throw new Error('Турнир не найден');
    return item;
  }

  async standings(event: ExternalEvent) {
    if (!this.enabled || !/^[A-F0-9]{32}$/.test(event.externalId)) throw new Error('Протокол недоступен');
    return this.cache.load(`historical:medals:${event.externalId}`, ttl.results(), async () =>
      historicMedals(await this.http.request('history', `/daten.php?wkid=${event.externalId}`)));
  }
}
