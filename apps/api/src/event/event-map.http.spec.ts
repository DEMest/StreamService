import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { EventMapController } from './event-map.controller';
import { EventMapDto } from './event-map.dto';
import { EventMapService } from './event-map.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('карта турниров через HTTP и PostgreSQL', () => {
  const schema = `event_map_${randomUUID().replaceAll('-', '')}`;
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
      controllers: [EventMapController],
      providers: [EventMapService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();

    await prisma.organization.createMany({ data: [
      { id: 'active', slug: 'active', name: 'active', passwordHash: 'fixture' },
      { id: 'inactive', slug: 'inactive', name: 'inactive', passwordHash: 'fixture', isActive: false },
    ] });
    const now = new Date();
    const common = {
      orgId: 'active', title: 'Кубок', sport: 'Борьба', regionCode: 'RU-NVS', level: 'regional',
      startsOn: now, endsOn: now, publishedAt: now, lat: 55, lng: 82,
    };
    await prisma.event.createMany({ data: [
      { ...common, id: 'live', startedAt: now },
      { ...common, id: 'waiting', lng: 82.001, level: 'local' },
      { ...common, id: 'finished', lng: 83, endedAt: now, level: 'international' },
      { ...common, id: 'old', endedAt: new Date(now.getTime() - 31 * 86400_000) },
      { ...common, id: 'draft', publishedAt: null },
      { ...common, id: 'no-point', lng: null },
      { ...common, id: 'inactive', orgId: 'inactive' },
      { ...common, id: 'far-east', lat: 65, lng: 177 },
      { ...common, id: 'far-west', lat: 65, lng: -177 },
    ] });
    await prisma.venue.createMany({ data: [
      { id: 'live-mat', eventId: 'live', number: 1 },
      { id: 'waiting-mat', eventId: 'waiting', number: 1 },
    ] });
    await prisma.athlete.createMany({ data: [
      { id: 'own', orgId: 'active', identityKey: 'own', firstName: 'Иван', lastName: 'Орлов', birthYear: 2011 },
      { id: 'foreign', orgId: 'inactive', identityKey: 'foreign', firstName: 'Илья', lastName: 'Орлов', birthYear: 2011 },
    ] });
    await prisma.bout.createMany({ data: [
      { eventId: 'live', venueId: 'live-mat', redAthleteId: 'own' },
      { eventId: 'waiting', venueId: 'waiting-mat', redAthleteId: 'foreign' },
      { eventId: 'waiting', venueId: 'live-mat', redAthleteId: 'own' },
    ] });
  });

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  function request(params: Record<string, string> = {}) {
    const query = new URLSearchParams({ bbox: '80,52,84,56', zoom: '18', ...params });
    return fetch(`${base}/v1/public/map/events?${query}`);
  }

  async function map(params?: Record<string, string>): Promise<EventMapDto> {
    const response = await request(params);
    expect(response.status).toBe(200);
    return response.json();
  }

  it('показывает опубликованные точки с уровнем и статусом, раскрывает кластер при увеличении', async () => {
    const overview = await map({ zoom: '7' });
    expect(overview.clusters).toEqual([{ lat: 55, lng: 82.0005, count: 2 }]);
    expect(overview.points.map(({ id }) => id)).toEqual(['finished']);
    const detail = await map();
    expect(detail.truncated).toBe(false);
    expect(detail.clusters).toEqual([]);
    expect(detail.points.map(({ id, level, status }) => ({ id, level, status }))).toEqual([
      { id: 'live', level: 'regional', status: 'live' },
      { id: 'waiting', level: 'local', status: 'waiting' },
      { id: 'finished', level: 'international', status: 'finished' },
    ]);
  });

  it('фильтрует вид спорта, регион, состояние и годы участников расписания', async () => {
    const filters = { sport: ' борЬБА ', regionCode: 'ru-nvs', birthYearFrom: '2010', birthYearTo: '2011' };
    expect((await map(filters)).points.map(({ id }) => id)).toEqual(['live']);
    expect((await map({ ...filters, sport: 'Футбол' })).points).toEqual([]);
    expect((await map({ ...filters, regionCode: 'RU-MOW' })).points).toEqual([]);
    expect((await map({ state: 'waiting' })).points.map(({ id }) => id)).toEqual(['waiting']);
    expect((await map({ state: 'live', birthYearFrom: '2012' })).points).toEqual([]);
  });

  it('учитывает переход области через 180-й меридиан', async () => {
    expect((await map({ bbox: '170,60,-170,70' })).points.map(({ id }) => id)).toEqual(['far-east', 'far-west']);
  });

  it.each([
    { bbox: '0,91,180,92' }, { bbox: '0,1,1,1' }, { bbox: '0,0,,50' },
    { zoom: '' }, { zoom: '23' }, { birthYearFrom: '2012', birthYearTo: '2011' },
  ])('отклоняет %j', async (params) => {
    expect((await request(params)).status).toBe(400);
  });
});
