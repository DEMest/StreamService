import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import { SessionAccessService } from '../auth/session-access.service';
import { configureApi } from '../common/api/configure-api';
import { EventFeedController } from '../event/event-feed.controller';
import { EventFeedService } from '../event/event-feed.service';
import { EventMapController } from '../event/event-map.controller';
import { EventMapService } from '../event/event-map.service';
import { PrismaService } from '../prisma/prisma.service';
import { SearchController } from '../search/search.controller';
import { SearchService } from '../search/search.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { AthleteCatalogController } from './athlete-catalog.controller';
import { AthleteCatalogService } from './athlete-catalog.service';
import { CatalogGeoService } from './catalog-geo.service';
import { CatalogCache } from './catalog-cache';
import { ExternalEvent, FederationAthlete, reference, sourceId } from './catalog-source';
import { CatalogService } from './catalog.service';
import { HistoricalSource } from './historical.source';
import { UwwSource } from './uww.source';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('Мировой каталог через HTTP и PostgreSQL', () => {
  const schema = `catalog_${randomUUID().replaceAll('-', '')}`;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const year = now.getUTCFullYear();
  const old = new Date('2008-05-01');
  const foreign: ExternalEvent = {
    source: 'uww', externalId: randomUUID(), slug: 'fixture', title: 'International cup', startsOn: day, endsOn: day,
    city: 'Astana', countryCode: 'KZ', country: 'Казахстан', disciplines: ['Вольная борьба'], ageGroups: ['U17'],
    sport: 'Борьба', officialUrl: 'https://uww.org/events/fixture', categories: [{ id: 'group:one', label: 'FS' }],
  };
  const duplicate: ExternalEvent = { ...foreign, externalId: randomUUID(), slug: 'another' };
  const historic: ExternalEvent = {
    ...foreign, source: 'historical', externalId: 'A'.repeat(32), slug: '1896', startsOn: '1896-04-10', endsOn: '1896-04-10',
  };
  const athlete: FederationAthlete = {
    id: 'uww:1:name', firstName: 'Ivan', lastName: 'Orlov', countryCode: 'RU', rank: 7,
    officialUrl: 'https://uww.org/athletes/name',
  };
  const namesake = { ...athlete, id: 'uww:2:other' };
  const uww = {
    name: 'uww', enabled: true,
    calendar: jest.fn(async (y: number) => y === year ? [foreign, duplicate] : []),
    running: jest.fn(async () => []),
    searchEvents: jest.fn(async () => ({ items: [foreign], more: false })),
    event: jest.fn(async () => foreign),
    cachedEvent: jest.fn(() => undefined as ExternalEvent | undefined),
    participants: jest.fn(async () => [athlete]),
    athletes: jest.fn(async () => ({ items: [athlete, namesake], more: false })),
    athlete: jest.fn(async () => ({ ...athlete, history: [{ title: 'Cup', startsOn: day, matches: [
      { red: athlete, blue: namesake, winner: 'red', finished: true }, { red: athlete, finished: false },
    ] }] })),
  };
  const history = {
    name: 'historical', enabled: true,
    calendar: jest.fn(async (y: number) => y === 1896 ? [historic] : []),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      controllers: [EventFeedController, EventMapController, AthleteCatalogController, SearchController],
      providers: [
        EventFeedService, EventMapService, CatalogCache, CatalogGeoService, CatalogService, AthleteCatalogService, SearchService,
        { provide: PrismaService, useValue: prisma },
        { provide: UwwSource, useValue: uww }, { provide: HistoricalSource, useValue: history },
        ...[ImageService, S3Service, ThumbnailService, JwtService, SessionAccessService].map(provide => ({ provide, useValue: {} })),
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    for (const id of ['org', 'other', 'disabled']) {
      await prisma.organization.create({ data: { id, slug: id, name: id, passwordHash: 'fixture', isActive: id !== 'disabled' } });
    }
    const common = {
      orgId: 'org', title: 'Первенство', sport: 'Борьба', level: 'local', discipline: 'FS', ageGroup: 'U17',
      city: 'Новосибирск', regionCode: 'RU-NVS', lat: 55, lng: 83, startsOn: now, endsOn: now, publishedAt: now,
    };
    await prisma.event.createMany({ data: [
      { ...common, id: 'live', startedAt: now, ageGroup: 'senior' }, { ...common, id: 'private', startedAt: now },
      { ...common, id: 'stranger', startedAt: now }, { ...common, id: 'today', lng: 177 },
      { ...common, id: 'old', startsOn: old, endsOn: old, endedAt: old, lng: -177 },
      { ...common, id: 'draft', publishedAt: null }, { ...common, id: 'disabled', orgId: 'disabled' },
      { ...common, id: 'unknown', lat: null, lng: null, city: null, regionCode: null },
    ] });
    await prisma.eventCatalogLink.create({ data: { eventId: 'live', ...reference(sourceId(foreign), 'event') } });
    for (const id of ['live', 'private', 'stranger']) {
      await prisma.stream.create({ data: { id, slug: id, orgId: id === 'stranger' ? 'other' : 'org',
        ingestKey: randomUUID(), feedMode: 'single', isLive: true, isPublic: id !== 'private' } });
      await prisma.venue.create({ data: { id, eventId: id, number: 1, streamId: id } });
    }
    await prisma.athlete.createMany({ data: ['local', 'opponent', 'outsider'].map(id => ({
      id, identityKey: id, orgId: id === 'outsider' ? 'other' : 'org', countryCode: 'RU',
      lastName: id === 'local' ? 'Орлов' : 'Петров', firstName: 'Иван', birthYear: 2011,
    })) });
    await prisma.athleteCatalogLink.create({ data: { athleteId: 'local', ...reference(athlete.id, 'athlete') } });
    await prisma.bout.createMany({ data: [
      { id: 'a', eventId: 'live', venueId: 'live', redAthleteId: 'local', blueAthleteId: 'opponent',
        startedAt: old, endedAt: now, winner: 'blue', weightClass: '57 кг' },
      { id: 'b', eventId: 'private', venueId: 'private', blueAthleteId: 'outsider', startedAt: old, endedAt: now },
      { id: 'c', eventId: 'private', venueId: 'live', blueAthleteId: 'local' },
      { id: 'd', eventId: 'live', venueId: 'live', blueAthleteId: 'opponent' },
    ] });
    for (const [id, streamId] of [['a', 'live'], ['b', 'private']]) {
      await prisma.broadcast.create({ data: { id, streamId, title: 'Мат', startedAt: old } });
      await prisma.boutRecording.create({ data: { boutId: id, broadcastId: id, startedAt: old, endedAt: now, manifestPath: 'index.m3u8' } });
    }
  });

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      try { await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await prisma.$disconnect(); }
    }
  });

  const request = (path: string, query: Record<string, string> = {}) =>
    fetch(`${base}/v1/public/${path}?${new URLSearchParams(query)}`);
  async function get(path: string, query?: Record<string, string>) {
    const response = await request(path, query);
    expect(response.status).toBe(200);
    return response.json();
  }
  const events = (q: Record<string, string> = {}) => get('events', { catalog: 'world', ...q });
  const ids = (page: { items: { id: string }[] }) => page.items.map(i => i.id);

  it('сохраняет прежнюю форму ответа и не вызывает источники без catalog=world', async () => {
    expect((await get('events')).items[0]).not.toHaveProperty('catalog');
    expect(await get('events/live')).not.toHaveProperty('catalog');
    expect(await get('search', { q: 'Орлов' })).not.toHaveProperty('events');
    expect(uww.calendar).not.toHaveBeenCalled();
    expect(uww.athletes).not.toHaveBeenCalled();
  });

  it('различает статус, дату и реальный публичный эфир, объединяет только подтверждённую пару', async () => {
    const page = await events();
    expect(ids(page)).toHaveLength(7);
    expect(page.items[0]).toMatchObject({
      id: 'live', catalog: { marker: 'broadcasting', liveCount: 1, participantCount: 2, recordingCount: 1 },
    });
    expect(ids(page)).toContain(sourceId(duplicate));
    expect(ids(page)).not.toContain(sourceId(foreign));
    for (const id of ['private', 'stranger']) {
      expect(page.items.find(e => e.id === id).catalog).toMatchObject({ marker: 'live', liveCount: 0, recordingCount: 0 });
    }
    expect(page.items.find(e => e.id === 'today').catalog).toMatchObject({ marker: 'upcoming', calendarNow: true });
    expect(ids(await events({ broadcast: '1' }))).toEqual(['live']);
    expect(ids(await events({ recordings: '1' }))).toEqual(['live']);
    expect(ids(await events({ period: 'now' })).sort()).toEqual(['live', 'private', 'stranger']);
    expect(ids(await events({ subscriptions: '1' }))).toEqual([]);
    expect(ids(await get('events/live/bouts', { section: 'recordings' }))).toEqual(['a']);
    expect(ids(await get('events/private/bouts', { section: 'recordings' }))).toEqual([]);
    expect(ids(await get('events/live/bouts', { section: 'schedule' }))).toEqual(['d']);
  });

  it('не импортирует архив и не открывает протокол до выбора подтверждённой категории', async () => {
    const page = await events({ year: '1896' });
    expect(ids(page)).toEqual([sourceId(historic)]);
    expect(page.coverage.historicalYears).toEqual([1896]);
    expect(history.calendar).toHaveBeenCalledWith(1896);
    expect((await request('events', { catalog: 'world', from: '2000-02-31' })).status).toBe(400);
    const path = `events/${encodeURIComponent(sourceId(foreign))}`;
    expect(await get(path)).toMatchObject({ id: 'live', catalog: { categories: [{ id: 'group:one' }] } });
    expect(uww.participants).not.toHaveBeenCalled();
    expect((await request(path + '/protocol', { part: 'participants', category: 'incorrect:id' })).status).toBe(400);
    expect(await get(path + '/protocol', { part: 'participants', category: 'group:one' })).toMatchObject({ participants: [athlete] });
    expect(await prisma.event.count()).toBe(8);
    expect(await prisma.athlete.count()).toBe(3);
  });

  it('фильтрует до пагинации, ищет на кириллице и латинице, отклоняет чужой курсор', async () => {
    const first = await events({ limit: '2' });
    const second = await events({ limit: '2', cursor: first.nextCursor });
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(4);
    expect((await request('events', { catalog: 'world', cursor: first.nextCursor, period: 'now' })).status).toBe(400);
    expect(ids(await events({ q: 'Иван Орлов' }))).toEqual(['live']);
    expect(ids(await events({ q: 'Novosibirsk', lastName: 'Орл', birthYear: '2011', weightClass: '57 кг' }))).toEqual(['live']);
    expect(ids(await events({ q: '2008' }))).toEqual(['old']);
    expect(ids(await events({ q: 'Astana' })).sort()).toEqual(['live', sourceId(duplicate)].sort());
    expect(ids(await events({ from: '2008-04-01', to: '2008-05-02' }))).toEqual(['old']);
    const result = await get('search', { catalog: 'world', q: 'Orlov' });
    expect(result.events.map(item => item.id)).toEqual(['live']);
    expect(result.athletes.map(item => item.id)).toEqual(['local', namesake.id]);
  });

  it('не находит по коду страны фрагмент названия другой страны в календаре и на карте', async () => {
    // В слове «Казахстан» после транслитерации встречается st.
    const filter = { year: '1896', country: 'ST' };
    expect(ids(await events(filter))).toEqual([]);
    const map = await get('map/events', { ...filter, bbox: '-180,-90,180,90', zoom: '3', catalog: 'world' });
    expect([...map.points, ...map.clusters]).toEqual([]);
    for (const country of ['Казахстан', 'KZ', 'KAZ', 'Казах']) {
      expect(ids(await events({ ...filter, country }))).toEqual([sourceId(historic)]);
    }
  });

  it('не включает спортсмена из Беларуси в фильтр RU', async () => {
    uww.athletes.mockResolvedValueOnce({
      items: [athlete, { ...namesake, countryCode: 'BY', country: 'Беларусь' }], more: false,
    });
    const page = await get('athletes', { source: 'uww', country: 'ru' });
    expect(ids(page)).toEqual(['local']);
  });

  it('находит местных спортсменов по названиям и кодам категорий до пагинации', async () => {
    const local = { source: 'local', limit: '1' };
    const page = await get('athletes', local);
    expect(page.items[0]).toMatchObject({ disciplines: ['Вольная борьба'], ageGroups: ['Взрослые'] });
    const filter = { ...local, discipline: page.items[0].disciplines[0], ageGroup: page.items[0].ageGroups[0] };
    const first = await get('athletes', filter);
    expect(ids(first)).toEqual(['local']);
    expect(ids(await get('athletes', { ...filter, cursor: first.nextCursor }))).toEqual(['opponent']);
    expect(ids(await get('athletes', { source: 'local', discipline: 'fs', ageGroup: 'SENIOR' })))
      .toEqual(['local', 'opponent']);
    expect(ids(await get('athletes', { source: 'local', discipline: 'LL', ageGroup: 'seniors' })))
      .toEqual(['local', 'opponent']);
    expect(ids(await get('athletes', { source: 'local', discipline: 'Вольн', ageGroup: 'взросл' })))
      .toEqual(['local', 'opponent']);
    expect(ids(await get('athletes', { ...filter, discipline: 'Греко-римская борьба' }))).toEqual([]);
    expect(ids(await get('athletes', { ...filter, ageGroup: 'Юниоры' }))).toEqual([]);
  });

  it('не превращает строку без букв и цифр в выборку всего каталога', async () => {
    expect(ids(await events({ q: '!?—' }))).toEqual([]);
    const result = await get('search', { q: '!?—', catalog: 'world' });
    expect(result.events).toEqual([]);
    expect(result.athletes).toEqual([]);
  });

  it('не повторяет местный турнир на следующей странице внешнего поиска', async () => {
    uww.calendar.mockResolvedValue([]);
    uww.searchEvents.mockResolvedValueOnce({ items: [duplicate], more: true })
      .mockResolvedValueOnce({ items: [foreign], more: false });
    try {
      const first = await events({ q: 'Первенство' });
      expect(ids(first)).toContain('live');
      expect(first.nextCursor).toBeTruthy();
      const last = await events({ q: 'Первенство', cursor: first.nextCursor });
      expect(ids(last)).toEqual([]);
      expect(last.nextCursor).toBeNull();
    } finally {
      uww.calendar.mockImplementation(async y => y === year ? [foreign, duplicate] : []);
    }
  });

  it('объединяет профиль, скрывает год рождения и считает только известные победы', async () => {
    const first = await get('athletes', { q: 'Иван Орлов', limit: '1' });
    expect(ids(first)).toEqual(['local']);
    expect(uww.athletes).toHaveBeenCalledWith('ivan orlov', 1);
    expect(ids(await get('athletes', { q: 'Иван Орлов', cursor: first.nextCursor }))).toEqual([namesake.id]);
    expect(ids(await get('athletes', { country: 'RU', weightClass: '57', recordings: '1', q: 'Orlov' }))).toEqual(['local']);
    const profile = await get('athletes/' + athlete.id);
    expect(profile).toMatchObject({
      athlete: { id: 'local', rank: 7, hasRecordings: true },
      bouts: { items: [{ id: 'a', hasRecording: true, redAthlete: { birthYear: null }, blueAthlete: { birthYear: null } }] },
      localRecord: { wins: 0, losses: 1 }, internationalRecord: { wins: 1, losses: 0 },
    });
    expect((await request('athletes/outsider')).status).toBe(404);
  });

  it('скрывает годы рождения у обоих углов в каталоге, сохраняя прежний контракт ленты', async () => {
    await prisma.bout.update({ where: { id: 'd' }, data: { redAthleteId: 'local', startedAt: now } });
    try {
      const legacy = await get('events/live');
      expect(legacy.venues[0].liveBout.redAthlete.birthYear).toBe(2011);
      const event = await get('events/live', { catalog: 'world' });
      const upcoming = (await events()).items.find(item => item.id === 'live');
      const profile = await get('athletes/local');
      const matches = await get('events/live/bouts', { section: 'matches' });
      for (const bout of [
        event.venues[0].liveBout, upcoming.venues[0].liveBout, ...profile.bouts.items, ...matches.items,
      ]) {
        expect(bout.redAthlete.birthYear).toBeNull();
        expect(bout.blueAthlete.birthYear).toBeNull();
      }
    } finally {
      await prisma.bout.update({ where: { id: 'd' }, data: { redAthleteId: null, startedAt: null } });
    }
  });

  it('подсказывает область превью только для ковра составного публичного эфира', async () => {
    await prisma.venue.update({ where: { id: 'live' }, data: { quad: 3 } });
    try {
      expect((await get('events/live', { catalog: 'world' })).catalog.thumbnailQuad).toBeUndefined();
      await prisma.stream.update({ where: { id: 'live' }, data: { feedMode: 'composite' } });
      expect((await get('events/live', { catalog: 'world' })).catalog).toMatchObject({
        thumbnailQuad: 3, thumbnailUrl: '/api/v1/public/events/live/venues/live/thumbnail',
      });
      const hidden = (await get('events/private', { catalog: 'world' })).catalog;
      expect(hidden.thumbnailQuad).toBeUndefined();
      expect(hidden.thumbnailUrl).toBeUndefined();
    } finally {
      await prisma.venue.update({ where: { id: 'live' }, data: { quad: null } });
      await prisma.stream.update({ where: { id: 'live' }, data: { feedMode: 'single' } });
    }
  });

  it('фильтрует выступления и записи спортсмена до limit и разделяет курсоры', async () => {
    const profile = await get('athletes/opponent', { limit: '1' });
    expect(profile.bouts.nextCursor).toBeTruthy();
    expect(ids(profile.bouts)).toEqual(['d']);
    const second = await get('athletes/opponent', { cursor: profile.bouts.nextCursor, limit: '1' });
    expect(ids(second.bouts)).toEqual(['a']);
    expect(second.bouts.nextCursor).toBeNull();
    const previous = await get('events/live/athletes/opponent', { limit: '1' });
    expect(ids(previous.bouts)).toEqual(['a']);
    expect((await request('athletes/opponent', { cursor: previous.bouts.nextCursor })).status).toBe(400);
    expect((await request('events/live/athletes/opponent', { cursor: profile.bouts.nextCursor })).status).toBe(400);
    expect((await get('athletes/opponent', { section: 'schedule', limit: '1' })).bouts.items.map(b => b.id)).toEqual(['d']);
    expect((await get('athletes/opponent', { section: 'recordings' })).bouts.items.map(b => b.id)).toEqual(['a']);
    expect((await request('athletes/opponent', { section: 'recordings', cursor: profile.bouts.nextCursor })).status).toBe(400);
    expect((await request('athletes/opponent', { section: 'private' })).status).toBe(400);
  });

  it('кластеризует весь набор, отмечает эфир и сохраняет точки на обеих сторонах меридиана', async () => {
    const params = { catalog: 'world', bbox: '-180,-85,180,85', zoom: '18' };
    const close = await get('map/events', params);
    expect(close.coverage.withoutCoordinates).toBe(1);
    expect(close.points.filter(p => p.lat === 55 && p.lng === 83)).toHaveLength(3);
    const wide = await get('map/events', { ...params, zoom: '5' });
    expect(wide.clusters).toContainEqual(expect.objectContaining({ count: 3, marker: 'broadcasting', broadcasting: 1, live: 3 }));
    const combined = await get('map/events', { ...params, bbox: '170,40,-170,70', zoom: '2' });
    expect(combined.points).toHaveLength(0);
    expect(combined.clusters).toHaveLength(1);
    expect(combined.clusters[0].count).toBe(2);
    expect(Math.abs(combined.clusters[0].lng)).toBeGreaterThan(170);
    expect(combined.clusters[0].firstEventId).toBeUndefined();
    expect(wide.clusters.find(group => group.broadcasting)?.firstEventId).toBe('live');
    const dateLine = await get('map/events', { ...params, bbox: '170,40,-170,70' });
    expect(dateLine.points.map(p => p.id).sort()).toEqual(['old', 'today']);
    const international = await get('map/events', { ...params, city: 'Астана', country: 'KZ' });
    expect(international.points).toEqual([expect.objectContaining({ id: sourceId(duplicate), lat: 51.1811, lng: 71.4278 })]);
    expect((await get('map/events', { ...params, year: '1896' })).points).toHaveLength(1);
    expect((await get('map/events', { ...params, birthYearFrom: '2011' })).points.map(p => p.id)).toEqual(['live']);
    expect((await request('map/events', { ...params, bbox: '190,0,180,40' })).status).toBe(400);
  });

  it('раскрывает соревнования в одном городе без приближения до конкретного здания', async () => {
    const row = { ...duplicate, externalId: randomUUID(), disciplines: ['Женская борьба'], ageGroups: ['U20'] };
    const filter = { catalog: 'world', bbox: '69,50,73,53', city: 'Астана', year: String(year) };
    uww.calendar.mockResolvedValueOnce([duplicate, row]);
    const wide = await get('map/events', { ...filter, zoom: '4' });
    expect(wide.clusters).toEqual([expect.objectContaining({ count: 2, cityLevel: true, city: 'Astana' })]);
    uww.calendar.mockResolvedValueOnce([duplicate, row]);
    const city = await get('map/events', { ...filter, zoom: '12' });
    expect(city.clusters).toEqual([]);
    expect(city.points).toHaveLength(2);
    expect(city.points).toContainEqual(expect.objectContaining({
      id: sourceId(row), cityLevel: true, startsOn: day, disciplines: row.disciplines, ageGroups: row.ageGroups,
    }));
    uww.event.mockResolvedValueOnce(duplicate);
    expect((await get('events/' + sourceId(duplicate))).catalog.cityLevel).toBe(true);
    expect((await get('events/live', { catalog: 'world' })).catalog.cityLevel).toBeUndefined();
  });

  it('начинает список прошедших в одной точке с последнего турнира', async () => {
    const earlier = { ...duplicate, externalId: '00000000-0000-0000-0000-000000000001', startsOn: '2019-01-02', endsOn: '2019-01-02' };
    const recent = { ...duplicate, externalId: '00000000-0000-0000-0000-000000000002', startsOn: '2019-02-02', endsOn: '2019-02-02' };
    const filter = { catalog: 'world', bbox: '69,50,73,53', city: 'Астана', year: '2019' };
    uww.calendar.mockResolvedValueOnce([earlier, recent]);
    const wide = await get('map/events', { ...filter, zoom: '3' });
    expect(wide.clusters[0].firstEventId).toBe(sourceId(recent));
    uww.calendar.mockResolvedValueOnce([earlier, recent]);
    const city = await get('map/events', { ...filter, zoom: '12' });
    expect(city.points.map(p => p.id)).toEqual([sourceId(recent), sourceId(earlier)]);
  });

  it('запрашивает город один раз, проверяет страну и переиспользует сохранённую точку', async () => {
    const previous = process.env.GEOCODER_URL;
    const mock = jest.spyOn(axios, 'get').mockResolvedValue({ data: { features: [
      { geometry: { type: 'Point', coordinates: [55, 11] }, properties: { type: 'city', name: 'Тестоград', countrycode: 'KZ' } },
      { geometry: { type: 'Point', coordinates: [86, 51] }, properties: { type: 'city', name: 'Тестоград', countrycode: 'RU' } },
    ] } });
    process.env.GEOCODER_URL = 'http://photon.test/api';
    try {
      await prisma.event.update({ where: { id: 'unknown' }, data: { city: 'Тестоград', regionCode: 'RU' } });
      const params = { catalog: 'world', bbox: '80,45,90,52', zoom: '18', city: 'Тестоград' };
      for (let i = 0; i < 2; i++) {
        const { points } = await get('map/events', params);
        expect(points).toEqual([expect.objectContaining({ id: 'unknown', lat: 51, lng: 86, cityLevel: true })]);
      }
      expect(await prisma.catalogCity.count()).toBe(1);
      expect(mock).toHaveBeenCalledTimes(1);
    } finally {
      mock.mockRestore();
      if (previous === undefined) delete process.env.GEOCODER_URL;
      else process.env.GEOCODER_URL = previous;
      await prisma.event.update({ where: { id: 'unknown' }, data: { city: null, regionCode: null } });
    }
  });

  it('сохраняет календарную карточку при сбое страницы и не выдумывает разделы протокола', async () => {
    uww.event.mockRejectedValueOnce(new Error('timeout'));
    uww.cachedEvent.mockReturnValueOnce({ ...duplicate, categories: undefined, active: false });
    const path = 'events/' + sourceId(duplicate);
    const card = await get(path);
    expect(card).toMatchObject({
      id: sourceId(duplicate), title: duplicate.title, venues: [],
      catalog: { source: 'uww', unavailable: true, liveCount: 0, officialUrl: duplicate.officialUrl },
    });
    expect(card.catalog.categories).toBeUndefined();
    uww.event.mockRejectedValueOnce(new Error('timeout'));
    expect((await request(path)).status).toBe(503);
  });

  it('отказывает независимо для каждого источника и сохраняет локальные данные', async () => {
    uww.calendar.mockRejectedValueOnce(new Error('timeout'));
    expect((await events({ year: String(year) })).coverage.unavailable).toContain('uww');
    uww.athlete.mockRejectedValueOnce(new Error('timeout'));
    expect(await get('athletes/local')).toMatchObject({ athlete: { id: 'local' }, coverage: { unavailable: ['uww'] } });
    uww.enabled = false;
    history.enabled = false;
    try {
      jest.clearAllMocks();
      const offline = await events();
      expect(ids(offline)).toHaveLength(6);
      expect(offline.items[0].catalog).not.toHaveProperty('externalRef');
      expect(ids(await events({ source: 'uww' }))).toEqual([]);
      expect(ids(await get('athletes')).sort()).toEqual(['local', 'opponent']);
      expect(await get('events/live', { catalog: 'world' })).toMatchObject({ catalog: { marker: 'broadcasting' } });
      expect((await request('events/' + sourceId(foreign))).status).toBe(404);
      expect((await request('athletes/' + athlete.id)).status).toBe(404);
      expect(uww.calendar).not.toHaveBeenCalled();
      expect(uww.event).not.toHaveBeenCalled();
      expect(history.calendar).not.toHaveBeenCalled();
      expect(uww.athletes).not.toHaveBeenCalled();
    } finally {
      uww.enabled = history.enabled = true;
    }
  });

  it('не теряет старые турниры сверх прежних 2000 до построения кластера', async () => {
    await prisma.event.createMany({ data: Array.from({ length: 2050 }, (_, i) => ({
      orgId: 'org', title: `Соревнования ${i}`, sport: 'Дзюдо', level: 'local',
      startsOn: old, endsOn: old, publishedAt: old, endedAt: old, lat: 55, lng: 83,
    })) });
    const data = await get('map/events', {
      catalog: 'world', bbox: '80,50,90,60', zoom: '3', source: 'local', sport: 'Дзюдо', period: 'past',
    });
    expect(data.truncated).toBe(false);
    expect(data.clusters).toEqual([expect.objectContaining({ count: 2050, marker: 'finished', broadcasting: 0 })]);
  });
});
