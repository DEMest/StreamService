import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as sharp from 'sharp';
import { configureApi } from '../common/api/configure-api';
import { athleteIdentityKey } from '../event/athlete-identity';
import type { EventFeedPageDto } from '../event/event-feed.dto';
import { EventFeedController } from '../event/event-feed.controller';
import { EventFeedService } from '../event/event-feed.service';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const studioUrl = '/v1/org/events';
const publicUrl = '/v1/public/events';
const input = {
  title: 'Кубок Студии', sport: 'Борьба', level: 'regional', startsOn: '2026-12-10', endsOn: '2026-12-11',
  city: 'Новосибирск', address: 'Спортивная, 1', lat: 55.02, lng: 82.93, timeZone: 'Asia/Novosibirsk',
};
const red = { athlete: { lastName: 'Иванов', firstName: 'Илья', school: 'Смена', birthYear: 2011 } };
const blue = { athlete: { lastName: 'Петров', firstName: 'Пётр', school: 'Смена', birthYear: 2010 } };

describePostgres('мастер турниров через HTTP и PostgreSQL', () => {
  const schema = `studio_event_${randomUUID().replaceAll('-', '')}`;
  const images = new Map<string, Buffer>();
  const s3 = {
    putObject: jest.fn(async (key: string, value: Buffer) => { images.set(key, value); }),
    getObjectBuffer: jest.fn(async (key: string) => images.get(key) ?? null),
    deleteObject: jest.fn(async (key: string) => { images.delete(key); }),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let orgId: string;
  let outsiderOrgId: string;
  let organizer: string;
  let outsider: string;
  let viewer: string;
  let fullStreamId: string;
  let compositeStreamId: string;
  let foreignStreamId: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'studio-event-test' })],
      controllers: [StudioEventController, EventFeedController],
      providers: [
        StudioEventService, EventFeedService, ImageService,
        { provide: PrismaService, useValue: prisma },
        { provide: S3Service, useValue: s3 },
        { provide: ThumbnailService, useValue: {} },
      ],
    }).compile();
    const [owner, other] = await Promise.all(['owner', 'other'].map((slug) =>
      prisma.organization.create({ data: { slug, name: slug, passwordHash: 'fixture' } }),
    ));
    const jwt = moduleRef.get(JwtService);
    orgId = owner.id;
    outsiderOrgId = other.id;
    organizer = jwt.sign({ sub: orgId, orgId, role: 'org_admin' });
    outsider = jwt.sign({ sub: outsiderOrgId, orgId: outsiderOrgId, role: 'org_admin' });
    viewer = jwt.sign({ sub: 'viewer', role: 'viewer' });
    const [full, composite, foreign] = await Promise.all([
      { orgId, slug: 'full', feedMode: 'single' },
      { orgId, slug: 'composite', feedMode: 'composite' },
      { orgId: outsiderOrgId, slug: 'foreign', feedMode: 'single' },
    ].map((data) => prisma.stream.create({ data: { ...data, ingestKey: randomUUID(), isPublic: true, previewImagePath: 'images/stream/preview.jpg' } })));
    fullStreamId = full.id;
    compositeStreamId = composite.id;
    foreignStreamId = foreign.id;
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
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

  function send(path: string, method: string, payload?: object, token = organizer) {
    return fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload && JSON.stringify(payload),
    });
  }

  async function create(path: string, payload: object, token = organizer): Promise<string> {
    const response = await send(path, 'POST', payload, token);
    const body = await response.json();
    expect({ status: response.status, body }).toEqual({ status: 201, body: { id: expect.any(String) } });
    return body.id;
  }

  const publicFeed = (query: Record<string, string>) => fetch(`${base}${publicUrl}?${new URLSearchParams(query)}`);

  async function feedPage(query: Record<string, string>): Promise<EventFeedPageDto> {
    const response = await publicFeed(query);
    expect(response.status).toBe(200);
    return response.json();
  }

  it('листает результаты по режиму, дате и id, сохраняя поиск на следующих порциях', async () => {
    const day = new Date('2026-12-15');
    const differentDay = new Date('2026-12-17');
    const common = {
      orgId, title: 'Кубок ленты', city: 'НОВОСИБИРСК', sport: 'Борьба', level: 'local',
      startsOn: day, endsOn: day, publishedAt: day,
    };
    const inactive = await prisma.organization.create({
      data: { slug: 'list-inactive', name: 'Отключённый клуб', passwordHash: 'fixture', isActive: false },
    });
    await prisma.event.createMany({ data: [
      { ...common, id: 'list-live1', startedAt: day },
      { ...common, id: 'list-live2', startedAt: day },
      { ...common, id: 'list-live-other-city', startedAt: day, city: 'Томск' },
      { ...common, id: 'list-archive-old', startsOn: new Date('2026-12-12'), startedAt: day, endedAt: day },
      { ...common, id: 'list-archive-new', title: 'Кубок Новосибирска 100%_юниоры', city: null, endedAt: day },
      { ...common, id: 'list-next-near' },
      { ...common, id: 'list-next-far', startsOn: differentDay, endsOn: differentDay },
      { ...common, id: 'list-draft', startedAt: day, publishedAt: null },
      { ...common, id: 'list-inactive', startedAt: day, orgId: inactive.id },
    ] });
    const query = { mode: 'live', q: 'новосибирск', limit: '1' };
    const first = await feedPage(query);
    expect(first.items.map(({ id }) => id)).toEqual(['list-live1']);
    expect(first.nextCursor).toEqual(expect.any(String));

    await prisma.event.update({ where: { id: 'list-live1' }, data: { endedAt: day } });
    const next = await feedPage({ ...query, cursor: first.nextCursor! });
    expect(next.items.map(({ id }) => id)).toEqual(['list-live2']);
    expect(next.nextCursor).toBeNull();
    for (const change of [{ mode: 'archive' }, { q: 'Томск' }]) {
      const response = await publicFeed({ ...query, ...change, cursor: first.nextCursor! });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'INVALID_CURSOR' });
    }

    const archive = await feedPage({ mode: 'archive', q: 'новосибирск' });
    expect(archive.items.map(({ id }) => id)).toEqual(['list-archive-new', 'list-live1', 'list-archive-old']);
    const upcoming = await feedPage({ mode: 'upcoming', q: 'новосибирск', limit: '1' });
    expect(upcoming.items.map(({ id }) => id)).toEqual(['list-next-near']);
    const future = await feedPage({ mode: 'upcoming', q: 'новосибирск', cursor: upcoming.nextCursor! });
    expect(future.items.map(({ id }) => id)).toEqual(['list-next-far']);

    const literal = await feedPage({ q: '%_' });
    expect(literal.items.map(({ id }) => id)).toEqual(['list-archive-new']);
  });

  it('применяет вес к той же схватке, фамилию и год к одному спортсмену его организации', async () => {
    const day = new Date('2026-12-15');
    const [orlov, petrov, foreignOrlov] = await Promise.all([
      { orgId, lastName: 'ОрлОВ', birthYear: 2011 },
      { orgId, lastName: 'Петров', birthYear: 2012 },
      { orgId: outsiderOrgId, lastName: 'Орлов', birthYear: 2011 },
    ].map((data) => prisma.athlete.create({
      data: { ...data, firstName: 'Иван', identityKey: randomUUID() },
    })));
    const ids = ['own-corner', 'opposite-corners', 'different-bouts', 'foreign-athlete', 'foreign-venue'];
    for (const id of ids) {
      await prisma.event.create({ data: {
        id, orgId, title: 'Кубок фильтров', sport: 'Вольная борьба', regionCode: 'RU-NSO',
        level: 'local', startsOn: day, endsOn: day, publishedAt: day,
      } });
      await prisma.venue.create({ data: { id: `mat-${id}`, eventId: id, number: 1 } });
    }
    await prisma.bout.createMany({ data: [
      { eventId: 'own-corner', venueId: 'mat-own-corner', blueAthleteId: orlov.id, weightClass: '57 КГ' },
      { eventId: 'opposite-corners', venueId: 'mat-opposite-corners',
        redAthleteId: foreignOrlov.id, blueAthleteId: petrov.id, weightClass: '57 кг' },
      { eventId: 'opposite-corners', venueId: 'mat-opposite-corners',
        redAthleteId: orlov.id, blueAthleteId: petrov.id, weightClass: '65 кг' },
      { eventId: 'different-bouts', venueId: 'mat-different-bouts', redAthleteId: orlov.id, weightClass: '65 кг' },
      { eventId: 'different-bouts', venueId: 'mat-different-bouts', redAthleteId: petrov.id, weightClass: '57 кг' },
      { eventId: 'foreign-athlete', venueId: 'mat-foreign-athlete', redAthleteId: foreignOrlov.id, weightClass: '57 кг' },
      { eventId: 'foreign-venue', venueId: 'mat-own-corner', redAthleteId: orlov.id, weightClass: '57 кг' },
    ] });

    const criteria = { q: 'Кубок фильтров', lastName: 'орл', birthYear: '2011', weightClass: '57 кг' };
    const exact = await feedPage({ ...criteria, sport: 'вольная борьба', regionCode: 'ru-nso' });
    expect(exact.items.map(({ id }) => id)).toEqual(['own-corner']);
    expect((await feedPage({ ...criteria, regionCode: 'RU-MOW' })).items).toEqual([]);
    expect((await feedPage({ ...criteria, sport: 'бокс' })).items).toEqual([]);
    expect((await feedPage({ ...criteria, lastName: 'орл%' })).items).toEqual([]);

    const split = await feedPage({ ...criteria, weightClass: '65 кг', birthYear: '2012' });
    expect(split.items).toEqual([]);
  });

  it('публикует 4 ковра и 10 схваток разом, сохраняет очередь и разрешает правки после публикации', async () => {
    const id = await create(studioUrl, input);
    const studio = `${studioUrl}/${id}`;
    const publicPath = `${publicUrl}/${id}`;
    expect((await fetch(base + publicPath)).status).toBe(404);
    expect((await send(studio + '/publish', 'POST')).status).toBe(409);

    const full = await create(studio + '/venues', { number: 1, streamId: fullStreamId });
    const quad2 = await create(studio + '/venues', { number: 2, streamId: compositeStreamId, quad: 2 });
    const quad3 = await create(studio + '/venues', { number: 3, streamId: compositeStreamId, quad: 3 });
    const scoreboard = await create(studio + '/venues', { number: 4 });
    expect((await send(studio + '/publish', 'POST')).status).toBe(409);
    const venues = [full, quad2, quad3, scoreboard];
    const bouts = Array.from({ length: 10 }, (_, index) => ({
      venueId: venues[index % venues.length],
      localTime: index === 0 ? '2026-12-10T09:30' : null,
      weightClass: 'до 60 кг',
      red,
      blue: { athlete: { ...blue.athlete, lastName: `Петров ${index + 1}` } },
    }));
    const importId = randomUUID();
    for (const _ of [1, 2]) {
      const result = await send(studio + '/bouts/import', 'POST', { importId, bouts });
      expect({ status: result.status, body: await result.json() }).toEqual({ status: 200, body: { count: 10 } });
    }
    const before = await send(studio, 'GET').then((response) => response.json());
    expect(before).toMatchObject({ startsOn: input.startsOn, endsOn: input.endsOn, timeZone: input.timeZone, publishedAt: null });
    expect(before.bouts.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 1, 2]);
    expect(before.bouts.map(({ blue }) => blue.lastName)).toEqual([1, 5, 9, 2, 6, 10, 3, 7, 4, 8].map((n) => `Петров ${n}`));
    expect(new Set(before.bouts.map(({ red }) => red.id)).size).toBe(1);
    expect(before.bouts[0].localTime).toBe('2026-12-10T09:30');
    expect((await prisma.bout.findUniqueOrThrow({ where: { id: before.bouts[0].id } })).scheduledAt?.toISOString())
      .toBe('2026-12-10T02:30:00.000Z');
    expect((await fetch(base + publicPath + '/bouts')).status).toBe(404);

    expect((await send(studio + '/publish', 'POST')).status).toBe(200);
    const audience = await fetch(base + publicPath).then((response) => response.json());
    expect(audience.venues.map(({ number, quad, thumbnailUrl }) => ({ number, quad, hasVideo: !!thumbnailUrl }))).toEqual([
      { number: 1, quad: null, hasVideo: true }, { number: 2, quad: 2, hasVideo: true },
      { number: 3, quad: 3, hasVideo: true }, { number: 4, quad: null, hasVideo: false },
    ]);
    const visible = await fetch(base + publicPath + '/bouts').then((response) => response.json());
    expect(visible.items).toHaveLength(10);
    expect(visible.items.every((bout) => bout.status === 'waiting')).toBe(true);
    await prisma.event.update({ where: { id }, data: { startedAt: new Date() } });
    expect((await send(studio, 'PATCH', { ...input, title: 'Кубок Студии — финал' })).status).toBe(200);
    expect((await send(studio + `/venues/${scoreboard}`, 'PATCH', { number: 4, streamId: fullStreamId })).status).toBe(200);
    expect((await prisma.event.findUniqueOrThrow({ where: { id } })).publishedAt).not.toBeNull();
    expect(await prisma.bout.count({ where: { eventId: id } })).toBe(10);
  });

  it('ограничивает доступ, проверяет связи и откатывает импорт целиком', async () => {
    const id = await create(studioUrl, input);
    const otherEvent = await create(studioUrl, { ...input, title: 'Чужой' }, outsider);
    const studio = `${studioUrl}/${id}`;
    const foreignVenue = await create(`${studioUrl}/${otherEvent}/venues`, { number: 1 }, outsider);
    const ownVenue = await create(studio + '/venues', { number: 2 });
    const foreignAthlete = await prisma.athlete.create({
      data: { ...blue.athlete, orgId: outsiderOrgId, identityKey: athleteIdentityKey(blue.athlete) },
    });
    expect((await fetch(base + studio)).status).toBe(401);
    expect((await send(studio, 'GET', undefined, viewer)).status).toBe(403);
    const foreignRequests: Array<[string, string, object?]> = [
      [studio, 'GET'], [studio, 'PATCH', input], [studio, 'DELETE'], [studio + '/publish', 'POST'],
      [studio + '/venues', 'POST', { number: 1 }],
      [studio + `/venues/${ownVenue}`, 'PATCH', { number: 1 }],
      [studio + '/poster', 'GET'],
    ];
    for (const [path, method, data] of foreignRequests) expect((await send(path, method, data, outsider)).status).toBe(404);
    const list = await send(studioUrl, 'GET', undefined, outsider).then((response) => response.json());
    expect(list.items.map((row) => row.id)).toEqual([otherEvent]);
    expect((await send(studio + '/venues', 'POST', { number: 4, streamId: foreignStreamId })).status).toBe(404);
    expect((await send(studio + '/venues', 'POST', { number: 4, quad: 1 })).status).toBe(400);
    expect((await send(studio + '/venues', 'POST', { number: 4, streamId: compositeStreamId, quad: 5 })).status).toBe(400);
    const testRed = { athlete: { ...red.athlete, lastName: 'Сидоров' } };
    const bout = { venueId: ownVenue, red: testRed, blue };
    expect((await send(studio + '/bouts', 'POST', { ...bout, venueId: foreignVenue })).status).toBe(404);
    expect((await send(studio + '/bouts', 'POST', { ...bout, blue: { athleteId: foreignAthlete.id } })).status).toBe(404);
    expect((await send(studio + '/bouts', 'POST', { ...bout, blue: { athlete: { ...testRed.athlete, lastName: 'сидоров' } } })).status).toBe(400);
    expect((await send(studioUrl + `/athletes/${foreignAthlete.id}`, 'PATCH', blue.athlete)).status).toBe(404);
    expect((await send(studioUrl, 'POST', { ...input, startsOn: '2026-02-31' })).status).toBe(400);
    expect((await send(studioUrl, 'POST', { ...input, endsOn: '2026-12-09' })).status).toBe(400);

    const previousAthletes = await prisma.athlete.count({ where: { orgId } });
    const invalid = await send(studio + '/bouts/import', 'POST', {
      importId: randomUUID(),
      bouts: [
        { ...bout, blue: { athlete: { ...blue.athlete, lastName: 'Новый' } } },
        { ...bout, red: { athlete: { ...red.athlete, lastName: '—' } } },
      ],
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'STUDIO_IMPORT_ROW_INVALID', message: expect.stringContaining('Строка 3') });
    expect(await prisma.bout.count({ where: { eventId: id } })).toBe(0);
    expect(await prisma.athlete.count({ where: { orgId } })).toBe(previousAthletes);

    const boutId = await create(studio + '/bouts', bout);
    const { redAthleteId } = await prisma.bout.findUniqueOrThrow({ where: { id: boutId } });
    expect((await send(studio + `/venues/${ownVenue}`, 'DELETE')).status).toBe(409);
    expect((await send(studioUrl + `/athletes/${redAthleteId}`, 'DELETE')).status).toBe(409);
    const edited = { ...testRed.athlete, firstName: 'Илья Артёмович' };
    expect((await send(studioUrl + `/athletes/${redAthleteId}`, 'PATCH', edited)).status).toBe(200);
    expect((await prisma.athlete.findUniqueOrThrow({ where: { id: redAthleteId! } })).identityKey).toBe(athleteIdentityKey(edited));
    expect((await send(studio + `/bouts/${boutId}`, 'DELETE')).status).toBe(204);
    expect((await send(studioUrl + `/athletes/${redAthleteId}`, 'DELETE')).status).toBe(204);
    expect((await send(studio + `/venues/${ownVenue}`, 'DELETE')).status).toBe(204);
  });

  it('держит афишу в черновике, проверяет загрузку и удаляет файлы перед удалением записей', async () => {
    const id = await create(studioUrl, input);
    const studio = `${studioUrl}/${id}`;
    const path = `${studio}/poster`;
    const venueId = await create(studio + '/venues', { number: 1 });
    const boutId = await create(studio + '/bouts', { venueId, red: { athlete: { ...red.athlete, lastName: 'Ф Новиков' } }, blue });
    const { redAthleteId } = await prisma.bout.findUniqueOrThrow({ where: { id: boutId } });
    const athletePath = `${studioUrl}/athletes/${redAthleteId}`;
    const decoded = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ff1122' } }).png().toBuffer();

    function upload(url: string, bytes: Uint8Array, token = organizer) {
      const form = new FormData();
      form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'poster.png');
      return fetch(base + url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    }

    expect((await upload(path, decoded, outsider)).status).toBe(404);
    expect((await upload(path, new Uint8Array([0, 0]))).status).toBe(415);
    expect((await upload(path, decoded.subarray(0, 8))).status).toBe(400);
    expect((await upload(path, decoded)).status).toBe(200);
    expect((await upload(athletePath + '/photo', decoded)).status).toBe(200);
    expect((await send(path, 'GET')).headers.get('Content-Type')).toContain('image/jpeg');
    expect((await send(athletePath + '/photo', 'GET', undefined, outsider)).status).toBe(404);
    expect((await fetch(`${base}${publicUrl}/${id}/poster`)).status).toBe(404);
    expect((await send(studio + '/publish', 'POST')).status).toBe(200);
    expect((await fetch(`${base}${publicUrl}/${id}/poster`)).status).toBe(200);
    expect((await fetch(`${base}${publicUrl}/${id}/athletes/${redAthleteId}/photo`)).status).toBe(200);

    s3.deleteObject.mockRejectedValueOnce(new Error('S3 unavailable'));
    expect((await send(studio, 'DELETE')).status).toBe(500);
    expect((await prisma.event.findUniqueOrThrow({ where: { id } })).posterPath).toBe(`images/event/${id}.jpg`);
    expect((await send(studio, 'DELETE')).status).toBe(204);
    expect(images.has(`images/event/${id}.jpg`)).toBe(false);
    expect(images.has(`images/athlete/${redAthleteId}.jpg`)).toBe(true);
    expect((await send(athletePath, 'DELETE')).status).toBe(204);
    expect(images.has(`images/athlete/${redAthleteId}.jpg`)).toBe(false);
  });
});
