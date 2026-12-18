import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { decodeCursor, encodeCursor } from '../common/api/cursor';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { EventFeedService } from '../event/event-feed.service';
import { PrismaService } from '../prisma/prisma.service';
import { AthleteCardDto, AthleteCatalogPageDto, AthleteCatalogQueryDto, GlobalAthleteProfileDto, GlobalAthleteQueryDto } from './athlete-catalog.dto';
import { coverageOf } from './calendar';
import { filterKey } from './catalog-query';
import { FederationAthlete, reference } from './catalog-source';
import { ageLabel, contains, countryCode, discipline, latin } from './catalog-text';
import { localAthletes, localCard } from './local-athletes';
import { UwwSource } from './uww.source';

type Position = { key: string; after?: string; page?: number; index?: number };

function position(raw: string, key: string) {
  return decodeCursor(raw, (value): value is Position => {
    const pos = value as Position;
    if (pos?.key !== key) return false;
    return pos.after !== undefined ? typeof pos.after === 'string' && EVENT_ID_PATTERN.test(pos.after) && !pos.page
      : Number.isSafeInteger(pos.page) && pos.page >= 1 && pos.page <= 10000
        && Number.isSafeInteger(pos.index) && pos.index >= 0 && pos.index < 5000;
  });
}

function combine(local?: AthleteCardDto, remote?: FederationAthlete): AthleteCardDto {
  if (!remote) return local;
  const merge = (a: string[] = [], b?: string) => [...new Set([...a, b].filter(Boolean))];
  return {
    id: local?.id ?? remote.id, source: local ? 'local' : 'uww', externalRef: remote.id,
    firstName: local?.firstName ?? remote.firstName, lastName: local?.lastName ?? remote.lastName,
    school: local?.school, photoUrl: local?.photoUrl,
    country: local?.country ?? remote.country, countryCode: local?.countryCode ?? remote.countryCode,
    sports: merge(local?.sports, 'Борьба'), ageGroups: merge(local?.ageGroups, remote.ageGroup),
    disciplines: merge(local?.disciplines, remote.discipline), weightClasses: merge(local?.weightClasses, remote.weightClass),
    rank: remote.rank, hasRecordings: local?.hasRecordings ?? false,
  };
}

function matches(item: AthleteCardDto, q: AthleteCatalogQueryDto) {
  if (q.country && !(countryCode(q.country) && countryCode(q.country) === item.countryCode) && !contains(q.country, item.country)) return false;
  if (q.sport && !contains(q.sport, ...item.sports)) return false;
  if (q.discipline && !contains(discipline(q.discipline), ...item.disciplines)) return false;
  if (q.ageGroup && !contains(ageLabel(q.ageGroup), ...item.ageGroups)) return false;
  if (q.weightClass && !contains(q.weightClass, ...item.weightClasses)) return false;
  return true;
}

function record(athlete?: FederationAthlete) {
  let wins = 0;
  let losses = 0;
  for (const match of athlete?.history?.flatMap(e => e.matches) ?? []) {
    if (!match.finished || !match.winner) continue;
    const corner = match.red?.id === athlete.id ? 'red' : match.blue?.id === athlete.id ? 'blue' : null;
    if (corner === match.winner) wins++;
    else if (corner) losses++;
  }
  return wins + losses ? { wins, losses } : undefined;
}

@Injectable()
export class AthleteCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly feed: EventFeedService,
    private readonly uww: UwwSource,
  ) {}

  async list(query: AthleteCatalogQueryDto): Promise<AthleteCatalogPageDto> {
    const coverage = coverageOf([this.uww]);
    const key = filterKey(query);
    const cursor = query.cursor ? position(query.cursor, key) : undefined;
    const items: AthleteCardDto[] = [];
    const result = (nextCursor: string | null = null) => ({ items, nextCursor, coverage });
    if (query.source === 'historical' || query.source === 'uww' && !this.uww.enabled) return result();
    const localOnly = query.source === 'local' || query.eventId || query.recordings || !this.uww.enabled;
    const includeLocal = query.source !== 'uww' || localOnly;
    if (includeLocal && !cursor?.page) {
      const rows = await localAthletes(this.prisma, query, { after: cursor?.after });
      for (const row of rows.slice(0, query.limit)) items.push(localCard(row, this.uww.enabled));
      if (rows.length > query.limit) return result(encodeCursor({ key, after: items[items.length - 1].id }));
    }
    if (localOnly) return result();

    // Одна порция API обращается максимум к двум страницам федерации даже
    // при редком фильтре. Курсор продолжает именно с непрочитанной строки.
    const term = latin(query.q ?? '');
    if (query.q?.trim() && term.length < 2) return result();
    let page = cursor?.page ?? 1;
    let index = cursor?.index ?? 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remote = await (term ? this.uww.athletes(term, page) : this.uww.athletes('', page, query.discipline))
        .catch(() => undefined);
      if (!remote) {
        coverage.unavailable.push('uww');
        return result();
      }
      const refs = remote.items.map(item => reference(item.id, 'athlete')?.externalId).filter(Boolean);
      const [linked, alreadyLocal] = await Promise.all([
        localAthletes(this.prisma, { limit: refs.length }, { refs }),
        includeLocal ? localAthletes(this.prisma, { ...query, limit: refs.length }, { refs }) : [],
      ]);
      const seen = new Set(alreadyLocal.map(row => row.externalId));
      const byId = new Map(linked.map(row => [row.externalId, localCard(row, true)]));
      for (; index < remote.items.length; index++) {
        const athlete = remote.items[index];
        const id = reference(athlete.id, 'athlete')?.externalId;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const item = combine(byId.get(id), athlete);
        if (!matches(item, query)) continue;
        if (items.length >= query.limit) return result(encodeCursor({ key, page, index }));
        items.push(item);
      }
      if (!remote.more) return result();
      page++;
      index = 0;
      if (items.length >= query.limit) break;
    }
    coverage.partial = true;
    return result(encodeCursor({ key, page, index }));
  }

  async profile(id: string, query: GlobalAthleteQueryDto): Promise<GlobalAthleteProfileDto> {
    const incoming = reference(id, 'athlete');
    const [row] = await localAthletes(this.prisma, { limit: 1 }, incoming ? { refs: [incoming.externalId] } : { id });
    const local = row && localCard(row, this.uww.enabled);
    const ref = reference(local?.externalRef ?? '', 'athlete') ?? incoming;
    const coverage = coverageOf([this.uww]);
    if (!local && (!ref || !this.uww.enabled)) throw new NotFoundException('Спортсмен не найден');
    if (!local && query.cursor) throw new BadRequestException('У профиля нет продолжения');
    const [profile, remote] = await Promise.all([
      local && this.feed.getAthleteProfile(row.entryId, local.id, query, { section: query.section }),
      ref && this.uww.enabled && !query.cursor ? this.uww.athlete(ref).catch(() => {
        coverage.unavailable.push('uww');
        return undefined;
      }) : undefined,
    ]);
    if (!local && !remote) throw new ServiceUnavailableException('Международный профиль временно недоступен');
    const bouts = profile?.bouts ?? { items: [], nextCursor: null };
    // В глобальной выдаче не публикуем годы рождения, включая соперников.
    for (const bout of bouts.items) {
      if (bout.redAthlete) bout.redAthlete.birthYear = null;
      if (bout.blueAthlete) bout.blueAthlete.birthYear = null;
    }
    coverage.partial = true;
    return {
      athlete: combine(local, remote), bouts, appearances: remote?.history ?? [], coverage,
      localRecord: row && row.wins + row.losses ? { wins: row.wins, losses: row.losses } : undefined,
      internationalRecord: record(remote), officialUrl: remote?.officialUrl,
    };
  }
}
