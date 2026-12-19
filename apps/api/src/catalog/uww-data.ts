import { z } from 'zod';
import {
  Appearance, Competitor, ExternalEvent, FederationAthlete, ProtocolMatch, Reference, sourceId, Standing,
  UWW_ATHLETE, UWW_EVENT,
} from './catalog-source';
import { ageLabel, countryCode, countryName, discipline, isDay } from './catalog-text';
import { pageField } from './uww-page';

const text = z.string().trim().min(1).max(240).regex(/^[^<>\u0000-\u001f]+$/);
const uuid = z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
const code = z.string().regex(/^[\w-]{1,32}$/);
const count = z.number().int().min(0).max(1_000_000);
const day = z.string().transform(value => value.replace(/^\$D/, '').slice(0, 10)).refine(isDay);
const date = z.object({ start: day, end: day.nullish() });
const country = z.object({ name: text.nullish(), iso_code: code.nullish(), ioc_code: code.nullish() });
const weight = z.object({ sport: code, age: code, weight: text.nullish(), title: text.nullish() });
const ranking = z.object({ rank: count, weight_category: weight.nullish() });
const person = z.object({
  id: z.string().regex(/^\d{1,14}$/), slug: z.string().max(180), country: country.nullish(),
  name: z.object({ firstname: z.string().trim().max(120), lastname: text }),
  world_ranking: ranking.nullish(), weight_category: weight.nullish(),
});
const entry = z.object({ id: z.string().max(64), athlete: z.unknown() });
const competition = z.object({
  id: uuid, timezone: text.nullish(),
  sub_events: z.array(z.object({
    id: uuid, weight_category: weight, count_entries: count.nullish(), count_matches: count.nullish(),
    bracket_layout: text.nullish(),
  })).max(500),
});
const tournament = z.object({
  id: uuid, slug: text, title: text, date, is_live: z.boolean().optional(),
  location: z.object({ city: z.array(z.object({ name: text, country: country.nullish() })).max(30) }).nullish(),
  sport: z.array(code).max(32).nullish(), age: z.array(code).max(32).nullish(),
  results_url: z.string().nullish(), schedule_url: z.string().nullish(),
  competitions: z.array(z.unknown()).max(50).nullish(),
});

function location(item?: z.infer<typeof country>) {
  // BRN означает Бруней в ISO и Бахрейн в таблице НОК. Явный спортивный код устраняет неоднозначность.
  const iso = countryCode(item?.ioc_code) ?? countryCode(item?.iso_code);
  return { countryCode: iso, country: countryName(iso, item?.name) };
}

function documentUrl(value?: string) {
  if (!value || value.length > 1000 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (['https://cdn.uww.org', 'https://uww.org'].includes(url.origin)
      && !url.username && !url.password && /\.pdf$/i.test(url.pathname)) return url.href;
}

function categoryText(category?: z.infer<typeof weight>) {
  return category?.weight ? `${category.weight} кг` : category?.title ?? undefined;
}

export function uwwEvent(data: unknown): ExternalEvent | undefined {
  const parsed = tournament.safeParse(data);
  if (!parsed.success) return;
  const item = parsed.data;
  const ref: Reference = { source: 'uww', externalId: item.id, slug: item.slug };
  if (!UWW_EVENT.test(sourceId(ref)) || item.date.end && item.date.end < item.date.start) return;
  const place = item.location?.city?.[0];
  const competitions = (item.competitions ?? []).flatMap(value => {
    const result = competition.safeParse(value);
    return result.success ? [result.data] : [];
  });
  const categories = competitions.flatMap(c => c.sub_events.map(group => ({
    id: `${c.id}:${group.id}`,
    label: [discipline(group.weight_category.sport), ageLabel(group.weight_category.age),
      categoryText(group.weight_category)].filter(Boolean).join(' · '),
    entries: group.count_entries ?? undefined, matches: group.count_matches ?? undefined,
    bracket: Boolean(group.bracket_layout),
  })));
  return {
    ...ref, title: item.title, startsOn: item.date.start, endsOn: item.date.end ?? item.date.start,
    ...location(place?.country), city: place?.name, sport: 'Борьба',
    disciplines: (item.sport ?? []).map(discipline), ageGroups: (item.age ?? []).map(ageLabel),
    active: item.is_live === true,
    officialUrl: `https://uww.org/events/${item.slug}`,
    resultsUrl: documentUrl(item.results_url), scheduleUrl: documentUrl(item.schedule_url),
    timeZone: competitions[0]?.timezone ?? undefined, categories,
    participantCount: categories.length && categories.every(c => c.entries !== undefined)
      ? categories.reduce((n, c) => n + c.entries, 0) : undefined,
  };
}

// Белый список спортивных полей. Даты рождения, контакты, биография и URL фотографий не попадают в кэш.
export function uwwAthlete(data: unknown, row?: unknown): FederationAthlete | undefined {
  const parsed = person.safeParse(data);
  if (!parsed.success) return;
  const item = parsed.data;
  const id = sourceId({ source: 'uww', externalId: item.id, slug: item.slug });
  if (!UWW_ATHLETE.test(id) || /[<>\u0000-\u001f]/.test(item.name.firstname)) return;
  const current = row ? ranking.safeParse(row).data : item.world_ranking;
  const group = current?.weight_category ?? item.weight_category;
  return {
    id, firstName: item.name.firstname, lastName: item.name.lastname, ...location(item.country),
    rank: current?.rank || undefined, weightClass: categoryText(group),
    discipline: group && discipline(group.sport), ageGroup: group && ageLabel(group.age),
    officialUrl: `https://uww.org/athletes/${item.slug}`,
  };
}

const match = z.object({
  number: count.nullish(), round: text.nullish(), round_order: count.nullish(), order: count.nullish(), mat: z.union([code, count]).nullish(),
  entry1: entry.nullish(), entry2: entry.nullish(), winner: z.object({ id: z.string() }).nullish(),
  technical_points: z.object({ entry1: count, entry2: count }).nullish(),
  victory_type: z.string().max(50).regex(/^[a-zA-Z0-9_ -]*$/).nullish(),
  endTime: count.nullish(), sub_event: z.object({ weight_category: weight.nullish() }).nullish(),
});

export function uwwMatch(data: unknown): ProtocolMatch | undefined {
  const parsed = match.safeParse(data);
  if (!parsed.success) return;
  const m = parsed.data;
  const red = uwwAthlete(m.entry1?.athlete);
  const blue = uwwAthlete(m.entry2?.athlete);
  if (!red && !blue) return;
  const winner = !m.winner ? undefined
    : m.winner.id === m.entry1?.id ? 'red' : m.winner.id === m.entry2?.id ? 'blue' : undefined;
  const finished = Boolean(winner || m.victory_type);
  return {
    number: m.number ?? undefined, mat: m.mat != null ? String(m.mat) : undefined,
    round: m.round ?? undefined, roundOrder: m.round_order ?? undefined, order: m.order ?? undefined,
    weightClass: categoryText(m.sub_event?.weight_category),
    red, blue, finished, winner,
    ...(finished && {
      redScore: m.technical_points?.entry1, blueScore: m.technical_points?.entry2,
      victoryMethod: m.victory_type || undefined, durationSeconds: m.endTime ?? undefined,
    }),
  };
}

export function uwwParticipant(data: unknown): Competitor | undefined {
  return uwwAthlete(entry.safeParse(data).data?.athlete);
}

export function uwwStanding(data: unknown): Standing | undefined {
  const item = z.object({
    rank: count.positive(), entry: z.object({ athlete: z.unknown(), wins: count.nullish(), losses: count.nullish() }),
  }).safeParse(data).data;
  const athlete = uwwAthlete(item?.entry.athlete);
  if (athlete) return { athlete, place: item.rank, wins: item.entry.wins, losses: item.entry.losses };
}

const participation = z.object({
  sub_event: z.object({
    event: z.object({ id: text, title: text, slug: z.string(), date }),
    weight_category: weight.nullish(),
  }),
  rank: count.nullish(), ranked: z.boolean().optional(), disqualified: z.boolean().optional(),
});

export function athleteHistory(data: string): Appearance[] {
  const byEvent = new Map<string, Appearance>();
  for (const key of ['entries', 'matches']) {
    const items = pageField(data, key, '[{');
    if (!Array.isArray(items)) continue;
    for (const raw of items) {
      const row = participation.safeParse(raw).data;
      if (!row) continue;
      const { event, weight_category: category } = row.sub_event;
      const id = sourceId({ source: 'uww', externalId: event.id, slug: event.slug });
      const group = `${event.id}/${category?.title ?? ''}`;
      const appearance: Appearance = byEvent.get(group) ?? {
        eventId: UWW_EVENT.test(id) ? id : undefined, title: event.title,
        startsOn: event.date.start, weightClass: categoryText(category), matches: [],
      };
      if (key === 'entries' && row.ranked && !row.disqualified && row.rank) appearance.place = row.rank;
      if (key === 'matches') {
        const bout = uwwMatch(raw);
        if (bout) appearance.matches.push(bout);
      }
      byEvent.set(group, appearance);
    }
  }
  return [...byEvent.values()].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
}

export function parseList<T>(raw: unknown, parse: (item: unknown) => T | undefined): T[] {
  const items = z.array(z.unknown()).max(5000).parse(raw);
  const valid = items.map(item => parse(item)).filter((item): item is T => item !== undefined);
  if (items.length && !valid.length) throw new Error('Неизвестный формат списка');
  return valid;
}
