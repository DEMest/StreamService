import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import * as sharp from 'sharp';
import { MailService } from '../notify/mail.service';
import { generateAccountPublicId } from '../auth/account-public-id';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { SessionAccessService } from '../auth/session-access.service';
import { UwwSource } from '../catalog/uww.source';
import { sourceId, type Reference } from '../catalog/catalog-source';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { athleteIdentityKey } from '../event/athlete-identity';
import { PublicBoutHighlightsController, StudioBoutHighlightsController } from '../event/bout-highlights.controller';
import { BoutHighlightsService } from '../event/bout-highlights.service';
import type { EventFeedPageDto } from '../event/event-feed.dto';
import { EventFeedController } from '../event/event-feed.controller';
import { EventFeedService } from '../event/event-feed.service';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { StudioChatController } from '../studio-assistant/studio-chat.controller';
import { StudioChatService } from '../studio-assistant/studio-chat.service';
import { StudioEventAccess } from './studio-event-access';
import { StudioExecutorController } from './studio-executor.controller';
import { StudioExecutorService } from './studio-executor.service';
import { OrgController } from './org.controller';
import { OrgService } from './org.service';
import { RecordingService } from '../recording/recording.service';
import { ChatGateway } from '../chat/chat.gateway';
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
  const source = {
    enabled: true,
    event: jest.fn(async (ref: Reference) => ref),
    athlete: jest.fn(async (ref: Reference) => ({ id: sourceId(ref) })),
  };
  const images = new Map<string, Buffer>();
  const s3 = {
    putObject: jest.fn(async (key: string, value: Buffer) => { images.set(key, value); }),
    getObjectBuffer: jest.fn(async (key: string) => images.get(key) ?? null),
    deleteObject: jest.fn(async (key: string) => { images.delete(key); }),
  };
  const mail = { canSendToRecipient: () => true, sendTo: jest.fn(async (_email: string, _subject: string, _text: string) => true) };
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
      controllers: [
        OrgController, StudioChatController, StudioExecutorController, StudioEventController,
        EventFeedController, PublicBoutHighlightsController, StudioBoutHighlightsController,
      ],
      providers: [
        OrgService, { provide: RecordingService, useValue: {} }, { provide: ChatGateway, useValue: {} },
        StudioEventAccess, StudioExecutorService, StudioEventService, StudioChatService, AccountSessionsService, SessionAccessService,
        EventFeedService, ImageService, BoutHighlightsService,
        { provide: UwwSource, useValue: source },
        { provide: PrismaService, useValue: prisma },
        { provide: MailService, useValue: mail },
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
    const reader = await prisma.user.create({ data: { login: 'viewer', role: 'ad_manager', passwordHash: 'fixture' } });
    viewer = jwt.sign({ sub: reader.id, role: reader.role });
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

  it('проверяет и атомарно снимает соответствия только своей организации, даже при отключении UWW', async () => {
    const eventRef = `uww:${randomUUID()}:cup`;
    const athleteRef = 'uww:1234:sample';
    const athlete = { ...red.athlete, lastName: 'Тестовый', countryCode: 'RU' };
    const id = await create(studioUrl, { ...input, catalogRef: eventRef, discipline: 'FS', ageGroup: 'U17' });
    const path = `${studioUrl}/${id}`;
    const venueId = await create(path + '/venues', { number: 1 });
    await create(path + '/bouts', { venueId, red: { athlete: { ...athlete, catalogRef: athleteRef } }, blue });
    const get = () => send(path, 'GET').then(res => res.json());
    const detail = await get();
    expect(detail).toMatchObject({
      title: input.title, catalogRef: eventRef, discipline: 'FS', ageGroup: 'U17',
      bouts: [{ red: { countryCode: 'RU', catalogRef: athleteRef } }],
    });
    const profile = `${studioUrl}/athletes/${detail.bouts[0].red.id}`;
    expect((await send(path, 'PATCH', { catalogRef: eventRef }, outsider)).status).toBe(404);
    expect((await send(profile, 'PATCH', { ...athlete, catalogRef: athleteRef }, outsider)).status).toBe(404);
    expect(source.event).toHaveBeenCalledTimes(1);
    expect(source.athlete).toHaveBeenCalledTimes(1);
    expect((await send(path, 'PATCH', { catalogRef: athleteRef })).status).toBe(400);
    expect((await send(studioUrl, 'POST', { ...input, catalogRef: eventRef })).status).toBe(409);
    expect(await prisma.event.count({ where: { title: input.title } })).toBe(1);
    source.enabled = false;
    try {
      expect((await send(path, 'PATCH', { catalogRef: eventRef })).status).toBe(503);
      expect((await send(path, 'PATCH', { title: 'Кубок' })).status).toBe(200);
      expect((await get()).catalogRef).toBe(eventRef);
      expect((await send(path, 'PATCH', { catalogRef: null })).status).toBe(200);
      expect((await send(profile, 'PATCH', { ...athlete, catalogRef: null })).status).toBe(200);
      const after = await get();
      expect(after.catalogRef).toBeUndefined();
      expect(after.bouts[0].red).toMatchObject(athlete);
      expect(after.bouts[0].red.catalogRef).toBeUndefined();
    } finally {
      source.enabled = true;
    }
  });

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

  it('создаёт пустой черновик одним действием и скрывает его до явной публикации', async () => {
    const path = studioUrl + '/drafts';
    expect((await send(path, 'POST', {}, viewer)).status).toBe(403);
    const id = await create(path, { title: 'Не заполнять', orgId: outsiderOrgId, publishedAt: new Date() });
    const studio = studioUrl + '/' + id;
    const publicPath = publicUrl + '/' + id;
    expect(await (await send(studio, 'GET')).json()).toMatchObject({
      id, title: '', sport: '', datesPending: true, city: null, lat: null, venues: [], bouts: [], publishedAt: null,
    });
    expect((await send(studio, 'GET', undefined, outsider)).status).toBe(404);
    expect((await fetch(base + publicPath)).status).toBe(404);
    expect((await feedPage({ mode: 'upcoming' })).items.map(item => item.id)).not.toContain(id);
    const venueId = await create(studio + '/venues', { number: 1 });
    await create(studio + '/bouts', { venueId, red, blue });
    expect((await send(studio + '/publish', 'POST')).status).toBe(409);
    expect((await send(studio, 'PATCH', input)).status).toBe(200);
    const saved = await (await send(studio, 'GET')).json();
    expect(saved).toMatchObject({ ...input, publishedAt: null });
    expect(saved.datesPending).toBeFalsy();
    expect((await fetch(base + publicPath)).status).toBe(404);
    expect((await send(studio + '/publish', 'POST')).status).toBe(200);
    expect((await fetch(base + publicPath)).status).toBe(200);
  });

  it('показывает справку организации даже с выключенным помощником', async () => {
    const path = studioUrl + '/assistant/help';
    expect((await send(path, 'GET', undefined, viewer)).status).toBe(403);
    const response = await send(path, 'GET', undefined, outsider);
    expect(response.status).toBe(200);
    expect(await response.json()).toContainEqual(expect.objectContaining({
      id: 'multiview', body: expect.stringContaining('Смотреть все вместе'),
    }));
  });

  describe('помощник организатора', () => {
    const path = studioUrl + '/assistant';
    const prompt = 'Кубок Студии в Новосибирске, четыре ковра';
    const status = async (token = organizer) => (await send(path + '/status', 'GET', undefined, token)).json();
    const tool = (name: string, fields: object) => ({ data: { choices: [{
      finish_reason: 'tool_calls', message: { tool_calls: [{ type: 'function', function: {
        name, arguments: JSON.stringify(fields),
      } }] },
    }] } });
    const reply = (fields: object, mode = 'create') => tool(mode + '_tournament_draft', fields);

    beforeEach(async () => {
      jest.replaceProperty(process, 'env', { ...process.env, DEEPSEEK_API_KEY: 'test-only' });
      jest.spyOn(axios, 'post').mockRejectedValue(new Error('Unexpected request'));
      await prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled: true } });
    });
    afterEach(async () => {
      jest.restoreAllMocks();
      await prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled: false } });
    });

    describe('сессии чата Студии', () => {
      const chat = path + '/chat';
      const url = chat + '/sessions';
      const list = async (token = organizer) => (await send(url, 'GET', undefined, token)).json();
      const read = async (id: string) => (await send(url + '/' + id, 'GET')).json();
      const start = async (binding: object = {}) => {
        const response = await send(url, 'POST', { expectedOrgId: orgId, ...binding });
        expect(response.status).toBe(201);
        const session = await response.json();
        expect(session).toMatchObject({ orgId, sessionId: expect.any(String), version: 0, messages: [], ...binding });
        return session;
      };
      const ask = (id: string, version: number, prompt: string, extra: object = {}, token = organizer) =>
        send(url + '/' + id, 'POST', { expectedOrgId: orgId, section: 'studio', version, prompt, ...extra }, token);
      const remove = (id: string, version: number, expectedOrgId = orgId, token = organizer) =>
        send(`${url}/${id}?version=${version}&expectedOrgId=${expectedOrgId}`, 'DELETE', undefined, token);
      const eventIds: string[] = [];
      const draft = async (title: string, token = organizer) => {
        const id = await create(studioUrl, { ...input, title }, token);
        eventIds.push(id);
        return id;
      };

      afterEach(async () => {
        await prisma.studioAssistantSession.deleteMany({ where: { orgId } });
        await prisma.studioAssistantChat.deleteMany({ where: { orgId } });
        await prisma.event.deleteMany({ where: { id: { in: eventIds.splice(0) } } });
      });

      it('объясняет передачу турнира по той же статье, которую видит организация в Справке', async () => {
        const articles = await (await send(path + '/help', 'GET')).json();
        const article = articles.find(item => item.id === 'executor');
        const eventId = await draft('Кубок клуба');
        const { sessionId } = await start({ eventId });
        const model = jest.mocked(axios.post).mockResolvedValueOnce(tool('studio_guide', { topic: 'events' }));
        const result = await (await ask(sessionId, 0, 'Как передать турнир исполнителю?', { eventId })).json();
        expect(result).toMatchObject({ action: 'reply', topic: 'events', eventId });
        expect(result.messages.at(-1).content).toContain(article.body.split('\n\n')[0]);
        const sent = JSON.stringify(model.mock.calls[0][1]);
        expect(sent).toContain(article.title);
        expect(sent).toContain('Принять приглашение');
        expect(sent).toContain('Отправить заявку');
        expect(sent).toContain('подтверждаете доступ');
        expect(sent).not.toContain(articles.find(item => item.id === 'recordings').title);
      });

      describe('схватки из чата', () => {
        const listPrompt = 'Можешь добавить в схватке первыми на 3 коврах будут выступать\nСидоров - Козлов\nСмолин - Мельников\n1 - 2\nслева синий справа красный';
        const prompt = 'Добавь первыми на все ковры пары Сидоров и Козлов, Смолин и Мельников, 1 и 2. Синие слева';
        const bouts = [
          { venueNumber: 1, blue: 'Сидоров', red: 'Козлов' },
          { venueNumber: 2, blue: 'Смолин', red: 'Мельников' },
          { venueNumber: 3, blue: '1', red: '2' },
        ];

        async function setup(numbers = [1, 2, 3]) {
          const eventId = await draft('Кубок трёх ковров');
          const path = studioUrl + '/' + eventId;
          const venues: string[] = [];
          for (const number of numbers) venues.push(await create(path + '/venues', { number }));
          const { sessionId } = await start({ eventId });
          const get = async () => (await send(path, 'GET')).json();
          return { sessionId, path, venues, eventId, get };
        }

        it('по уточнению создаёт обычные схватки с участниками, временем и общей с ручным вводом очередью', async () => {
          const { eventId, sessionId, venues, path, get } = await setup([7]);
          await create(path + '/bouts', { venueId: venues[0], red, blue });
          const pair = { venueNumber: 7, blue: 'Сидоров', red: 'Козлов' };
          const model = jest.mocked(axios.post).mockResolvedValueOnce(tool('add_tournament_bouts', { bouts: [pair] }))
            .mockResolvedValueOnce(tool('add_tournament_bouts', { bouts: [
              { venueNumber: 7, blue: { lastName: 'Сидоров', firstName: 'Ян' }, red: { lastName: 'Козлов', firstName: 'Лев' },
                localTime: '2026-12-10T14:00', weightClass: '60 кг' },
              { venueNumber: 7, blue: { lastName: 'Козлов', firstName: 'Лев' }, red: { lastName: 'Орлов', firstName: 'Иван' } },
            ] }));
          expect((await ask(sessionId, 0, 'Ковёр 7, добавь синий Сидоров, красный Козлов', { eventId })).status).toBe(200);
          const correction = 'Сидоров Ян, Козлов Лев. В 14:00 первого дня, 60 кг. Следом синий Козлов Лев и красный Орлов Иван';
          const proposed = await (await ask(sessionId, 1, correction, { eventId })).json();
          expect(proposed).toMatchObject({ version: 2, canConfirmBouts: true });
          expect(proposed.messages.at(-1).content).toMatch(/14:00.*60 кг/);
          const context = JSON.stringify(model.mock.calls[1][1]);
          for (const secret of [orgId, venues[0], eventId, 'Иванов', 'Петров', 'pendingBouts']) expect(context).not.toContain(secret);
          expect((await ask(sessionId, 2, 'Да', { eventId })).status).toBe(200);
          const { bouts: schedule } = await get();
          expect(schedule).toMatchObject([
            { sequence: 1, red: red.athlete },
            { sequence: 2, venueId: venues[0], blue: { lastName: 'Сидоров', firstName: 'Ян' },
              red: { lastName: 'Козлов', firstName: 'Лев' }, localTime: '2026-12-10T14:00', weightClass: '60 кг' },
            { sequence: 3, red: { lastName: 'Орлов' }, localTime: null },
          ]);
          expect(schedule[1].red.id).toBe(schedule[2].blue.id);
          expect((await send(path + '/publish', 'POST')).status).toBe(200);
          expect((await ask(sessionId, 3, prompt, { eventId })).status).toBe(409);
        });

        it('отклоняет чужую привязку, устаревшие очереди, занятое первое место и отмену', async () => {
          const { eventId, sessionId, get, path, venues } = await setup();
          const other = await draft('Другой турнир');
          const model = jest.mocked(axios.post).mockResolvedValue(tool('add_tournament_bouts', { bouts, first: true }));
          expect((await (await ask(sessionId, 0, prompt, { eventId })).json()).canConfirmBouts).toBe(true);
          expect((await ask(sessionId, 1, 'Да', { eventId: other })).status).toBe(409);
          expect((await ask(sessionId, 1, 'Да')).status).toBe(409);
          await create(path + '/bouts', { venueId: venues[2], red, blue });
          const stale = await (await ask(sessionId, 1, 'Да', { eventId })).json();
          expect(stale.action).toBe('reply');
          expect(stale.messages.at(-1).content).toContain('изменился');
          expect(stale.canConfirmBouts).toBeFalsy();
          const occupied = await (await ask(sessionId, 2, prompt, { eventId })).json();
          expect(occupied.messages.at(-1).content).toContain('уже есть первая пара');
          expect(occupied.canConfirmBouts).toBeFalsy();
          model.mockResolvedValueOnce(tool('add_tournament_bouts', { bouts }));
          expect((await (await ask(sessionId, 3, 'Тогда в конец', { eventId })).json()).canConfirmBouts).toBe(true);
          expect((await (await ask(sessionId, 4, 'Отмена', { eventId })).json()).canConfirmBouts).toBeFalsy();
          expect(model).toHaveBeenCalledTimes(3);
          expect((await get()).bouts).toHaveLength(1);
        });

        it('переспрашивает про неизвестный ковёр, придуманное имя или одинаковых участников без частичной записи', async () => {
          const { sessionId, eventId, get } = await setup();
          const model = jest.mocked(axios.post);
          const invalid = [
            { ...bouts[2], venueNumber: 10 },
            { ...bouts[2], red: { lastName: 'Козлов', firstName: 'Роман' } },
            { ...bouts[2], blue: '№ 2' },
          ];
          for (const [version, row] of invalid.entries()) {
            model.mockResolvedValueOnce(tool('add_tournament_bouts', { bouts: [bouts[0], row] }));
            const response = await (await ask(sessionId, version, prompt, { eventId })).json();
            expect(response).toMatchObject({ action: 'reply', topic: 'bouts' });
            expect(response.canConfirmBouts).toBeFalsy();
            expect(response.messages.at(-1).content).toContain('?');
          }
          expect((await get()).bouts).toEqual([]);
        });

        it('даёт сверить углы и номера, запоминает предложение и ставит пары первыми без вымышленных профилей', async () => {
          const { eventId, sessionId, venues, get, path } = await setup();
          const preview = await (await ask(sessionId, 0, listPrompt, { eventId })).json();
          expect(preview).toMatchObject({ version: 1, topic: 'bouts', action: 'reply', canConfirmBouts: true });
          const summary = preview.messages.at(-1).content;
          expect(summary).toMatch(/Ковёр 1.*синий Сидоров.*красный Козлов/);
          expect(summary).toMatch(/Ковёр 3.*синий 1.*красный 2/);
          expect(summary).toContain('подписи');
          expect((await get()).bouts).toEqual([]);
          expect(await read(sessionId)).toMatchObject({ canConfirmBouts: true, messages: preview.messages });
          expect(JSON.stringify(preview)).not.toContain(venues[0]);
          const saved = await (await ask(sessionId, 1, 'Добавить схватки', { eventId })).json();
          expect(saved).toMatchObject({ version: 2, action: 'update', topic: 'bouts' });
          expect(saved.canConfirmBouts).toBeFalsy();
          expect(axios.post).not.toHaveBeenCalled();
          expect((await ask(sessionId, 1, 'Да', { eventId })).status).toBe(409);
          expect((await get()).bouts).toMatchObject(bouts.map(({ blue, red }, i) => ({
            venueId: venues[i], sequence: 1, status: 'waiting', blue: null, red: null, blueLabel: blue, redLabel: red,
          })));
          expect((await send(path + '/publish', 'POST')).status).toBe(409);
          const [planned] = (await get()).bouts;
          const edited = await send(path + '/bouts/' + planned.id, 'PATCH', { venueId: venues[0], red, blue });
          expect(edited.status).toBe(200);
          const [completed] = (await get()).bouts;
          expect(completed).toMatchObject({ id: planned.id, red: red.athlete, blue: blue.athlete });
          expect(completed.redLabel).toBeUndefined();
          expect(completed.blueLabel).toBeUndefined();
        });
      });

      it('после переключения продолжает переписку выбранного канала и передаёт модели только его название', async () => {
        const [north, south] = await Promise.all(['Северная арена', 'Южная арена'].map(name =>
          prisma.stream.create({ data: {
            orgId, name, slug: randomUUID(), ingestKey: randomUUID(), previewKey: randomUUID(), isPublic: false,
          } }),
        ));
        try {
          const first = await start({ streamId: north.id });
          const second = await start({ streamId: south.id });
          const northId = first.sessionId;
          const southId = second.sessionId;
          const model = jest.mocked(axios.post);
          const connect = 'Как подключить OBS по SRT?';
          const record = 'Как записать финал?';
          model.mockResolvedValueOnce(tool('studio_guide', { topic: 'broadcast' }))
            .mockResolvedValueOnce(tool('studio_guide', { topic: 'recording' }))
            .mockResolvedValueOnce(tool('studio_guide', { topic: 'access' }));
          expect((await ask(northId, 0, connect)).status).toBe(200);
          const recorded = await (await ask(southId, 0, record)).json();
          expect(recorded).toMatchObject({ sessionId: southId, streamName: south.name, version: 1 });
          expect(recorded.messages).toHaveLength(2);
          const resumed = await (await ask(northId, 1, 'Как скрыть эфир?')).json();
          expect(resumed.messages).toHaveLength(4);
          expect(resumed.messages[0]).toEqual({ role: 'user', content: connect });
          const sent = JSON.stringify(model.mock.calls[2][1]);
          for (const known of [connect, north.name]) expect(sent).toContain(known);
          for (const secret of [record, south.name, orgId, northId, north.id, north.ingestKey, north.previewKey, north.slug]) {
            expect(sent).not.toContain(secret);
          }
          const sessions = await list();
          expect(sessions).toMatchObject([
            { id: northId, streamId: north.id, streamName: north.name, version: 2 },
            { id: southId, streamId: south.id, streamName: south.name, version: 1 },
          ]);
          for (const item of sessions) {
            expect(item.name).toMatch(/\S/);
            expect(new Date(item.updatedAt).toISOString()).toBe(item.updatedAt);
            expect(item).not.toHaveProperty('messages');
          }
          expect((await remove(northId, 1)).status).toBe(409);
          const restored = await read(northId);
          expect(restored).toMatchObject({ messages: resumed.messages, streamId: north.id, version: 2 });
          const responses = JSON.stringify([first, second, sessions, recorded, resumed, restored]);
          for (const key of [north.ingestKey, north.previewKey, south.ingestKey, south.previewKey]) {
            expect(responses).not.toContain(key);
          }
          expect((await remove(northId, 2)).status).toBe(204);
          expect(await list()).toEqual([sessions[1]]);
          expect(await read(southId)).toMatchObject({ messages: recorded.messages, streamId: south.id, version: 1 });
          expect(await prisma.stream.findUnique({ where: { id: north.id, orgId } })).toMatchObject({ name: north.name });
        } finally {
          await prisma.stream.deleteMany({ where: { orgId, id: { in: [north.id, south.id] } } });
        }
      });

      it('хранит последние 12 пар выбранного чата и сохраняет его название', async () => {
        const { sessionId } = await start();
        const model = jest.mocked(axios.post).mockResolvedValue(tool('studio_guide', { topic: 'recording' }));
        for (let i = 0; i < 14; i++) {
          expect((await ask(sessionId, i, 'Как записать финал №' + i + '?')).status).toBe(200);
        }
        const { messages } = await read(sessionId);
        expect(messages).toHaveLength(24);
        expect(messages[0].content).toBe('Как записать финал №2?');
        const sent = JSON.stringify(model.mock.calls[13][1]);
        expect(sent).not.toContain('Как записать финал №0?');
        expect(sent).toContain('Как записать финал №1?');
        expect(await list()).toMatchObject([{ id: sessionId, name: 'Как записать финал №0?' }]);
      });

      it('показывает короткий адрес безымянного канала только организатору', async () => {
        const stream = await prisma.stream.create({ data: {
          orgId, slug: randomUUID(), ingestKey: randomUUID(), previewKey: randomUUID(), isPublic: false,
        } });
        try {
          const chat = await start({ streamId: stream.id });
          expect(chat.streamName).toBe(stream.slug);
          const model = jest.mocked(axios.post).mockResolvedValueOnce(tool('studio_guide', { topic: 'recording' }));
          expect((await ask(chat.sessionId, 0, 'Как настроить запись?')).status).toBe(200);
          expect(JSON.stringify(model.mock.calls[0][1])).not.toContain(stream.slug);
        } finally {
          await prisma.stream.deleteMany({ where: { orgId, id: stream.id } });
        }
      });

      it('правит только явно указанный черновик своего чата и сохраняет его после удаления переписки', async () => {
        const { sessionId } = await start();
        const model = jest.mocked(axios.post);
        model.mockResolvedValueOnce(reply({ title: 'Кубок Урала' }));
        const created = await (await ask(sessionId, 0, 'Создай Кубок Урала')).json();
        expect(created).toMatchObject({ version: 1, action: 'create', eventId: expect.any(String) });
        const { eventId } = created;
        eventIds.push(eventId);
        const other = await draft('Кубок Сибири');
        const second = await start({ eventId: other });
        const edit = 'Поменяй город на Томск';
        expect((await ask(sessionId, 1, edit, { eventId: other })).status).toBe(409);
        expect(model).toHaveBeenCalledTimes(1);
        const update = reply({ city: 'Томск' }, 'update');
        model.mockResolvedValueOnce(update).mockResolvedValueOnce(update);
        expect((await ask(sessionId, 1, edit)).status).toBe(422);
        const saved = await (await ask(sessionId, 1, edit, { eventId })).json();
        expect(saved).toMatchObject({ version: 2, action: 'update', eventId, title: 'Кубок Урала' });
        expect(JSON.stringify(model.mock.calls[2][1])).not.toContain('Кубок Сибири');
        expect(await list()).toMatchObject([
          { id: sessionId, eventId, title: 'Кубок Урала' },
          { id: second.sessionId, eventId: other, title: 'Кубок Сибири' },
        ]);
        expect((await remove(sessionId, 2)).status).toBe(204);
        expect(await (await send(studioUrl + '/' + eventId, 'GET')).json()).toMatchObject({ city: 'Томск' });
        expect(await (await send(studioUrl + '/' + other, 'GET')).json()).toMatchObject({ city: input.city });
        expect(await read(second.sessionId)).toEqual(second);
      });

      it('отказывает без доступа и скрывает чужие сессии, каналы и черновики до вызова модели', async () => {
        const foreign = await draft('Чужой турнир', outsider);
        const { sessionId } = await start();
        const other = { expectedOrgId: outsiderOrgId };
        expect((await send(url, 'POST', other)).status).toBe(409);
        expect((await remove(sessionId, 0, outsiderOrgId)).status).toBe(409);
        for (const binding of [{ streamId: foreignStreamId }, { eventId: foreign }]) {
          expect((await send(url, 'POST', { expectedOrgId: orgId, ...binding })).status).toBe(404);
        }
        expect((await send(url, 'GET', undefined, outsider)).status).toBe(403);
        expect((await send(url, 'POST', other, outsider)).status).toBe(403);
        expect((await remove(sessionId, 0, outsiderOrgId, outsider)).status).toBe(403);
        await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: true } });
        try {
          expect(await list(outsider)).toEqual([]);
          expect((await send(url + '/' + sessionId, 'GET', undefined, outsider)).status).toBe(404);
          expect((await ask(sessionId, 0, prompt, other, outsider)).status).toBe(404);
          expect((await remove(sessionId, 0, outsiderOrgId, outsider)).status).toBe(404);
          expect(axios.post).not.toHaveBeenCalled();
        } finally {
          await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: false } });
        }
      });

      it('показывает прежнюю переписку и позволяет удалить её из списка', async () => {
        expect(await list()).toEqual([]);
        jest.mocked(axios.post).mockResolvedValueOnce(tool('studio_guide', { topic: 'broadcast' }));
        const old = await (await send(chat, 'POST', {
          expectedOrgId: orgId, version: 0, section: 'studio', prompt: 'Как подключить OBS?',
        })).json();
        expect(await list()).toMatchObject([{ id: 'legacy', version: 1 }]);
        expect(await read('legacy')).toMatchObject({ sessionId: 'legacy', messages: old.messages, version: 1 });
        expect((await remove('legacy', 1)).status).toBe(204);
        expect(await list()).toEqual([]);
        expect((await send(url + '/legacy', 'GET')).status).toBe(404);
        expect(await (await send(chat, 'GET')).json()).toEqual({ orgId, version: 2, messages: [] });
      });

      it('не восстанавливает удалённую сессию и не создаёт турнир по запоздалому ответу', async () => {
        const session = await start();
        const id = session.sessionId;
        expect(await read(id)).toEqual(session);
        const count = await prisma.event.count({ where: { orgId } });
        jest.mocked(axios.post).mockImplementationOnce(async () => {
          expect((await remove(id, 0)).status).toBe(204);
          return reply({ title: 'Запоздалый турнир' });
        });
        expect((await ask(id, 0, 'Создай турнир')).status).toBe(404);
        expect(await prisma.event.count({ where: { orgId } })).toBe(count);
        expect(await list()).toEqual([]);
        expect((await send(url + '/' + id, 'GET')).status).toBe(404);
        expect((await ask(id, 0, 'Где турнир?')).status).toBe(404);
        expect(axios.post).toHaveBeenCalledTimes(1);
      });
    });

    describe('общий чат Студии', () => {
      const url = path + '/chat';
      const ask = (version: number, extra: object = {}, token = organizer) => send(url, 'POST', {
        expectedOrgId: orgId, version, section: 'studio', prompt: 'Создай турнир Кубок Студии', ...extra,
      }, token);
      const read = async (token = organizer) => (await send(url, 'GET', undefined, token)).json();
      const guide = tool('studio_guide', { topic: 'broadcast' });
      afterEach(async () => {
        await prisma.studioAssistantChat.deleteMany({ where: { orgId } });
      });

      it('даёт справку и уточняет до создания, продолжает диалог между разделами без копии в турнире', async () => {
        const model = jest.mocked(axios.post);
        const count = await prisma.event.count({ where: { orgId } });
        expect(await read()).toEqual({ orgId, version: 0, messages: [] });
        model.mockResolvedValueOnce(guide);
        const help = await (await ask(0, { prompt: 'Как подключить OBS?' })).json();
        expect(help).toMatchObject({ orgId, version: 1, action: 'reply', topic: 'broadcast' });
        expect(await read()).toMatchObject({ orgId, version: 1, topic: 'broadcast' });
        const question = 'Сколько будет ковров?';
        model.mockResolvedValueOnce(tool('ask_clarification', { question }));
        const detail = await (await ask(1, { section: 'events', prompt: 'Готовим турнир' })).json();
        expect(detail).toMatchObject({ action: 'reply', version: 2 });
        expect(detail.messages.at(-1)).toEqual({ role: 'assistant', content: question });
        expect(await read()).toEqual({ orgId, version: 2, messages: detail.messages });
        expect(await prisma.event.count({ where: { orgId } })).toBe(count);

        model.mockResolvedValueOnce(reply({ title: input.title, venueCount: 2 }));
        const created = await (await ask(2, { section: 'events', prompt: 'Создай турнир Кубок Студии, два ковра' })).json();
        expect(created).toMatchObject({ orgId, version: 3, action: 'create', title: input.title, eventId: expect.any(String) });
        const { eventId } = created;
        const studio = studioUrl + '/' + eventId;
        const event = await (await send(studio, 'GET')).json();
        expect(event).toMatchObject({ publishedAt: null, venues: [{ number: 1 }, { number: 2 }] });
        expect(event).not.toHaveProperty('assistantMessages');
        const venueId = await create(studio + '/venues', { number: 3, streamId: fullStreamId });
        await create(studio + '/bouts', { venueId, red, blue });
        model.mockResolvedValueOnce(reply({ city: 'Томск' }, 'update'));
        const updated = await (await ask(3, { section: 'event', prompt: 'Поменяй город на Томск', eventId })).json();
        expect(updated).toMatchObject({ version: 4, action: 'update', eventId, title: input.title });
        expect(await read()).toEqual({ orgId, version: 4, messages: updated.messages, eventId, title: input.title });
        const sent = JSON.stringify(model.mock.calls[3][1]);
        for (const known of ['Как подключить OBS?', question, input.title]) expect(sent).toContain(known);
        for (const secret of [orgId, eventId, venueId, fullStreamId, red.athlete.lastName]) expect(sent).not.toContain(secret);
        const saved = await (await send(studio, 'GET')).json();
        expect(saved.city).toBe('Томск');
        expect(saved).not.toHaveProperty('assistantMessages');
        model.mockResolvedValueOnce(guide);
        const info = await (await ask(4, { section: 'stream', prompt: 'Как подключить OBS?', eventId })).json();
        expect(info).toMatchObject({ version: 5, action: 'reply', eventId, title: input.title });
        expect((await send(studio + '/publish', 'POST')).status).toBe(200);
        expect(await read()).toEqual({ orgId, version: 5, messages: info.messages, topic: 'broadcast' });
        expect((await ask(5, { eventId })).status).toBe(409);
        model.mockResolvedValueOnce(guide);
        expect((await ask(5, { section: 'stream', prompt: 'Как подключить OBS?' })).status).toBe(200);
      });

      it('не создаёт пустой турнир, когда для единственного изменения не хватает часового пояса', async () => {
        const count = await prisma.event.count({ where: { orgId } });
        jest.mocked(axios.post).mockResolvedValueOnce(reply({ plannedStartTime: '15:00' }));
        const result = await (await ask(0, { prompt: 'Создай турнир с началом в 15:00' })).json();
        expect(result).toMatchObject({ version: 1, action: 'reply' });
        expect(result.messages.at(-1).content).toContain('часовом поясе');
        expect(await prisma.event.count({ where: { orgId } })).toBe(count);
      });

      it('создаёт новый черновик при выбранном старом, забывает удалённый и не выбирает неявно', async () => {
        const first = await create(studioUrl, input);
        const model = jest.mocked(axios.post);
        model.mockResolvedValueOnce(reply({}));
        const next = await (await ask(0, { eventId: first, prompt: 'Создай новый пустой турнир' })).json();
        expect(next).toMatchObject({ version: 1, title: '', action: 'create', eventId: expect.any(String) });
        expect(next.eventId).not.toBe(first);
        expect((await (await send(studioUrl + '/' + first, 'GET')).json()).title).toBe(input.title);
        model.mockResolvedValueOnce(reply({ title: 'Не менять' }, 'update'));
        expect((await ask(1, { prompt: 'Поменяй название' })).status).toBe(422);
        expect(await read()).toMatchObject({ version: 1, eventId: next.eventId, title: '' });
        expect((await send(studioUrl + '/' + next.eventId, 'DELETE')).status).toBe(204);
        expect(await read()).toEqual({ orgId, version: 1, messages: next.messages });
        model.mockResolvedValueOnce(reply({ title: input.title }));
        expect((await ask(1)).status).toBe(200);
      });

      it('проверяет доступ, организацию, версию и раздел до отправки и не раскрывает чужой чат', async () => {
        expect((await fetch(base + url)).status).toBe(401);
        for (const token of [viewer, outsider]) {
          expect((await send(url, 'GET', undefined, token)).status).toBe(403);
          expect((await ask(0, { expectedOrgId: outsiderOrgId }, token)).status).toBe(403);
        }
        expect((await ask(0, { expectedOrgId: outsiderOrgId })).status).toBe(409);
        expect((await ask(1)).status).toBe(409);
        for (const invalid of [{ version: -1 }, { eventId: null }, { section: fullStreamId }, { prompt: ' ' }]) {
          expect((await ask(0, invalid)).status).toBe(400);
        }
        const foreign = await create(studioUrl, input, outsider);
        try {
          expect((await ask(0, { eventId: foreign })).status).toBe(404);
          expect(axios.post).not.toHaveBeenCalled();
          await prisma.studioAssistantChat.create({ data: {
            orgId, eventId: foreign, messages: [{ role: 'user', content: 'Только для владельца' }],
          } });
          expect(await read()).not.toHaveProperty('eventId');
          await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: true } });
          expect(await read(outsider)).toEqual({ orgId: outsiderOrgId, version: 0, messages: [] });
        } finally {
          await prisma.event.delete({ where: { id: foreign, orgId: outsiderOrgId } });
          await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: false } });
        }
      });

      it('оставляет 12 последних пар реплик и не применяет запоздалый ответ из другой вкладки', async () => {
        const model = jest.mocked(axios.post);
        const count = await prisma.event.count({ where: { orgId } });
        const messages = Array.from({ length: 12 }, (_, i) => [
          { role: 'user', content: 'Вопрос ' + i }, { role: 'assistant', content: 'Ответ ' + i },
        ]).flat();
        await prisma.studioAssistantChat.create({ data: { orgId, version: 12, messages } });
        model.mockImplementationOnce(async () => {
          const concurrent = await ask(12, { prompt: 'Как подключить OBS?' });
          expect(concurrent.status).toBe(200);
          return reply({ title: 'Поздний ответ' });
        }).mockResolvedValueOnce(guide);
        expect((await ask(12)).status).toBe(409);
        const chat = await read();
        expect(chat.version).toBe(13);
        expect(chat.messages).toHaveLength(24);
        expect(chat.messages[0]).toEqual(messages[2]);
        expect(chat.messages.at(-2).content).toBe('Как подключить OBS?');
        expect(await prisma.event.count({ where: { orgId } })).toBe(count);
      });

      it('отклоняет ответ после ручной правки, отключения помощника или смены сессии', async () => {
        const eventId = await create(studioUrl, input);
        const studio = studioUrl + '/' + eventId;
        const model = jest.mocked(axios.post);
        const delayed = async (during: () => Promise<unknown>, token = organizer) => {
          model.mockImplementationOnce(async () => {
            await during();
            return reply({ city: 'Томск' }, 'update');
          });
          return (await ask(0, { eventId, prompt: 'Поменяй город на Томск' }, token)).status;
        };
        expect(await delayed(() => send(studio, 'PATCH', { title: 'Вручную' }))).toBe(409);
        const access = (studioAssistantEnabled: boolean) =>
          prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled } });
        expect(await delayed(() => access(false))).toBe(403);
        await access(true);
        const account = await prisma.account.create({ data: {
          email: 'studio-chat@example.test', passwordHash: 'fixture', displayName: 'Клуб',
          emailVerifiedAt: new Date(), consentAt: new Date(), consentVersion, preferredOrgId: orgId,
          organizations: { connect: { id: orgId } },
        } });
        try {
          const sessions = app.get(AccountSessionsService);
          const { accessToken } = await sessions.open(account.id, account.credentialVersion);
          expect(await delayed(() => prisma.accountSession.deleteMany({ where: { accountId: account.id } }), accessToken)).toBe(401);
          expect(model).toHaveBeenCalledTimes(3);
        } finally {
          await prisma.account.delete({ where: { id: account.id } });
        }
        expect(await read()).toEqual({ orgId, version: 0, messages: [] });
        expect(await (await send(studio, 'GET')).json()).toMatchObject({ title: 'Вручную', city: input.city });
      });
    });

    it('только для подключённых организаций, проверяет доступ до вызова модели', async () => {
      const eventId = await create(studioUrl, input);
      expect(await status()).toMatchObject({ enabled: true });
      expect(await status(outsider)).toMatchObject({ enabled: false });
      expect((await send(path, 'POST', { prompt, orgId }, outsider)).status).toBe(403);
      expect((await send(path, 'POST', { prompt }, viewer)).status).toBe(403);
      expect((await send(path, 'POST', { prompt: ' ' })).status).toBe(400);
      expect((await send(path, 'POST', { prompt, eventId: null })).status).toBe(400);
      await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: true } });
      try {
        expect((await send(path, 'POST', { prompt, eventId }, outsider)).status).toBe(404);
      } finally {
        await prisma.organization.update({ where: { id: outsiderOrgId }, data: { studioAssistantEnabled: false } });
      }
      delete process.env.DEEPSEEK_API_KEY;
      expect((await status()).enabled).toBe(false);
      expect((await send(path, 'POST', { prompt })).status).toBe(403);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('по одному запросу сохраняет только черновик и ковры своей организации', async () => {
      jest.mocked(axios.post).mockResolvedValueOnce(reply({
        title: input.title, sport: input.sport, startsOn: input.startsOn, endsOn: input.endsOn, city: input.city, venueCount: 4,
      }));
      const response = await send(path, 'POST', { prompt, orgId: outsiderOrgId });
      expect(response.status).toBe(200);
      const { id } = await response.json();
      const saved = await (await send(studioUrl + '/' + id, 'GET')).json();
      expect(saved).toMatchObject({
        title: input.title, startsOn: input.startsOn, endsOn: input.endsOn, lat: null, lng: null, publishedAt: null,
      });
      expect(saved.venues.map(v => [v.number, v.streamId])).toEqual([[1, null], [2, null], [3, null], [4, null]]);
      expect((await fetch(base + publicUrl + '/' + id)).status).toBe(404);
      expect((await send(studioUrl + '/' + id, 'GET', undefined, outsider)).status).toBe(404);
      expect(saved.assistantMessages).toEqual([{ role: 'user', content: prompt }, { role: 'assistant', content: expect.any(String) }]);
    });

    it('уточняет, помнит ответы после перезагрузки и не передаёт модели участников и идентификаторы', async () => {
      const ask = 'Сколько будет ковров?';
      const model = jest.mocked(axios.post);
      model.mockResolvedValueOnce({ data: { choices: [{ finish_reason: 'stop', message: { content: ask } }] } });
      const first = await send(path, 'POST', { prompt: 'Готовим турнир' });
      expect(first.status).toBe(200);
      const { id } = await first.json();
      const studio = studioUrl + '/' + id;
      const read = async () => (await send(studio, 'GET')).json();
      expect((await read()).assistantMessages.at(-1)).toEqual({ role: 'assistant', content: ask });
      await send(studio, 'PATCH', { ...input, regionCode: 'RU-NSO' });
      const venueId = await create(studio + '/venues', { number: 2, streamId: fullStreamId });
      await create(studio + '/bouts', { venueId, red, blue });
      model.mockResolvedValueOnce(reply({ venueCount: 2, city: 'Омск', plannedStartTime: '14:00', plannedEndTime: '18:00' }, 'update'));
      expect((await send(path, 'POST', { prompt: 'Два, перенеси в Омск с 14 до 18', eventId: id })).status).toBe(200);
      const sent = JSON.stringify(model.mock.calls[1][1]);
      for (const known of [ask, 'Готовим турнир', input.title]) expect(sent).toContain(known);
      for (const privateValue of [id, orgId, fullStreamId, red.athlete.lastName]) expect(sent).not.toContain(privateValue);
      const changed = await read();
      expect(changed.assistantMessages).toHaveLength(4);
      expect(changed).toMatchObject({
        title: input.title, timeZone: input.timeZone, city: 'Омск', lat: null, lng: null, regionCode: null,
        plannedStartTime: '14:00', plannedEndTime: '18:00', publishedAt: null,
        venues: [{ number: 1, streamId: null }, { id: venueId, number: 2, streamId: fullStreamId }],
      });
      expect((await send(studio + '/publish', 'POST')).status).toBe(200);
      expect((await send(path, 'POST', { prompt, eventId: id })).status).toBe(409);
      expect(model).toHaveBeenCalledTimes(2);
      expect(await (await fetch(base + publicUrl + '/' + id)).text()).not.toContain(ask);
    });

    it('уточняет пояс для часов, поддерживает один день и показывает фактические изменения в чате', async () => {
      const fields = { startsOn: '2026-12-14', plannedStartTime: '14:00', plannedEndTime: '18:00' };
      const model = jest.mocked(axios.post);
      model.mockResolvedValueOnce(reply(fields));
      const first = await send(path, 'POST', { prompt: '14 декабря с 14 до 18' });
      expect(first.status).toBe(200);
      const { id } = await first.json();
      const read = async () => (await send(studioUrl + '/' + id, 'GET')).json();
      const waiting = await read();
      expect(waiting.assistantMessages.at(-1).content).toContain('часов');
      expect(waiting.plannedEndTime).toBeFalsy();
      model.mockResolvedValueOnce(reply({ ...fields, timeZone: input.timeZone }, 'update'));
      expect((await send(path, 'POST', { eventId: id, prompt: 'По Новосибирску' })).status).toBe(200);
      const saved = await read();
      expect(saved).toMatchObject({ ...fields, timeZone: input.timeZone, publishedAt: null });
      expect(saved.assistantMessages.at(-1).content).toContain('18:00');
      expect(saved.assistantMessages.at(-1).content).toContain(input.timeZone);
    });

    it('отбрасывает запоздалый ответ при ручной правке, публикации или отзыве доступа', async () => {
      const id = await create(studioUrl, input);
      const studio = studioUrl + '/' + id;
      const venueId = await create(studio + '/venues', { number: 1 });
      await create(studio + '/bouts', { venueId, red, blue });
      const model = jest.mocked(axios.post);
      const delayed = async (during: () => Promise<unknown>) => {
        model.mockImplementationOnce(async () => {
          await during();
          return reply({ title: 'Опоздавшая правка', venueCount: 2 }, 'update');
        });
        return (await send(path, 'POST', { prompt, eventId: id })).status;
      };
      expect(await delayed(() => send(studio, 'PATCH', { title: 'Вручную' }))).toBe(409);
      const access = (studioAssistantEnabled: boolean) =>
        prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled } });
      expect(await delayed(() => access(false))).toBe(403);
      await access(true);
      expect(await delayed(() => send(studio + '/publish', 'POST'))).toBe(409);
      const saved = await (await send(studio, 'GET')).json();
      expect(saved.title).toBe('Вручную');
      expect(saved.venues).toHaveLength(1);
    });
  });

  it('сохраняет неполные данные, публикует без дат и показывает единственный день с местным временем', async () => {
    const id = await create(studioUrl + '/drafts', {});
    const path = studioUrl + '/' + id;
    const venueId = await create(path + '/venues', { number: 1 });
    await create(path + '/bouts', { venueId, red, blue });
    expect((await send(path, 'PATCH', { title: 'Без дат' })).status).toBe(200);
    expect((await send(path + '/publish', 'POST')).status).toBe(200);
    const card = async () => (await fetch(base + publicUrl + '/' + id)).json();
    expect(await card()).toMatchObject({ title: 'Без дат', datesPending: true });
    expect((await feedPage({ mode: 'upcoming', q: 'Без дат' })).items).toMatchObject([{ id, datesPending: true }]);
    expect((await send(path, 'PATCH', { title: null })).status).toBe(409);
    expect((await send(path, 'PATCH', { endsOn: input.startsOn })).status).toBe(400);
    expect((await send(path, 'PATCH', { lat: 54 })).status).toBe(400);
    expect((await send(path, 'PATCH', { plannedStartTime: '14:00' })).status).toBe(400);
    const times = { plannedStartTime: '14:00', plannedEndTime: '18:00', timeZone: input.timeZone };
    expect((await send(path, 'PATCH', { startsOn: '2026-12-14', ...times })).status).toBe(200);
    expect(await card()).toMatchObject({ title: 'Без дат', startsOn: '2026-12-14', endsOn: '2026-12-14', ...times });
    expect((await send(path, 'PATCH', { plannedEndTime: '13:00' })).status).toBe(400);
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

  it('публикует сетку Arena до определения одного или обоих участников полуфиналов и медальных схваток', async () => {
    const eventId = await create(studioUrl, input);
    const studio = `${studioUrl}/${eventId}`;
    const venueId = await create(studio + '/venues', { number: 1 });
    const first = await create(studio + '/bouts', { venueId, red, blue });
    const { redAthleteId } = await prisma.bout.findUniqueOrThrow({ where: { id: first } });
    const rounds = ['1/2 Final', 'Final 3-5', 'Final 1-2'];
    await prisma.bout.createMany({ data: rounds.map((arenaStage, i) => ({
      eventId, venueId, arenaStage, sequence: i + 2, arenaNumber: i + 2, externalId: `uww:cup:f${i}`,
      redAthleteId: i === 0 ? redAthleteId : null,
    })) });

    const draft = await send(studio, 'GET').then(r => r.json());
    expect(draft.bouts.map(b => b.pendingArenaRound)).toEqual([undefined, 'semifinal', 'bronze', 'final']);
    expect((await send(studio + '/publish', 'POST')).status).toBe(200);
    const visible = await fetch(`${base}${publicUrl}/${eventId}/bouts`).then(r => r.json());
    expect(visible.items).toHaveLength(4);
    expect(visible.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: draft.bouts[1].id, status: 'waiting', redAthlete: expect.any(Object), blueAthlete: null }),
      expect.objectContaining({ id: draft.bouts[3].id, status: 'waiting', redAthlete: null, blueAthlete: null }),
    ]));
  });

  it('не пропускает неполные пары вне сетки финалов Arena, конфликт и чужого спортсмена', async () => {
    const eventId = await create(studioUrl, input);
    const studio = `${studioUrl}/${eventId}`;
    const venueId = await create(studio + '/venues', { number: 1 });
    const foreign = await prisma.athlete.create({ data: {
      orgId: outsiderOrgId, identityKey: randomUUID(), lastName: 'Чужой', firstName: 'Участник',
    } });
    const final = { eventId, venueId, arenaStage: 'Final 1-2', arenaNumber: 8, externalId: 'uww:cup:f8' };
    for (const invalid of [
      { arenaNumber: null, externalId: null }, { arenaStage: '1/4 Final' }, { arenaStage: null },
      { arenaRosterConflict: true }, { startedAt: new Date() }, { blueAthleteId: foreign.id },
    ]) {
      const { id } = await prisma.bout.create({ data: { ...final, ...invalid } });
      const draft = await send(studio, 'GET').then(r => r.json());
      expect(draft.bouts[0].pendingArenaRound).toBeUndefined();
      expect((await send(studio + '/publish', 'POST')).status).toBe(409);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).publishedAt).toBeNull();
      await prisma.bout.delete({ where: { id } });
    }
  });

  it('публикует пустое расписание только с активным «Секретарём» и ковром, сохраняя проверку пар', async () => {
    const eventId = await create(studioUrl, input);
    const studio = `${studioUrl}/${eventId}`;
    const publish = () => send(studio + '/publish', 'POST');
    const subscribe = (secretaryUntil: Date | null) =>
      prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil } });
    const active = new Date(Date.now() + 86_400_000);
    try {
      await subscribe(active);
      await prisma.event.update({ where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1' } });
      expect((await publish()).status).toBe(409);
      const venueId = await create(studio + '/venues', { number: 1 });
      const partial = await prisma.bout.create({ data: { eventId, venueId } });
      expect((await publish()).status).toBe(409);
      expect((await send(studio + '/bouts/' + partial.id, 'DELETE')).status).toBe(204);
      expect(await (await send(studio, 'GET')).json()).toMatchObject({
        secretaryEnabled: true, publishedAt: null, partner: null, bouts: [],
      });

      await subscribe(new Date(0));
      expect((await publish()).status).toBe(409);
      expect((await fetch(`${base}${publicUrl}/${eventId}`)).status).toBe(404);
      await subscribe(active);
      expect((await send(studio + '/publish', 'POST', undefined, outsider)).status).toBe(404);
      expect((await publish()).status).toBe(200);
      const visible = await fetch(`${base}${publicUrl}/${eventId}/bouts`);
      expect(visible.status).toBe(200);
      expect((await visible.json()).items).toEqual([]);
    } finally {
      await subscribe(null);
    }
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

  async function scheduledBout() {
    const eventId = await create(studioUrl, input);
    const studio = `${studioUrl}/${eventId}`;
    const venueId = await create(studio + '/venues', { number: 1 });
    const other = await create(studio + '/venues', { number: 2 });
    const boutId = await create(studio + '/bouts', { venueId, red, blue });
    const path = `${studio}/bouts/${boutId}`;
    return { eventId, venueId, other, boutId, path };
  }

  it('в «Секретаре» до старта смена углов и перенос пары на другой ковёр повышают версию', async () => {
    const { eventId, venueId, other, boutId, path } = await scheduledBout();
    await prisma.event.update({ where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1' } });
    const before = await prisma.bout.findUniqueOrThrow({ where: { id: boutId } });
    expect((await send(path, 'PATCH', { venueId, red: blue, blue: red })).status).toBe(200);
    expect(await prisma.bout.findUniqueOrThrow({ where: { id: boutId } })).toMatchObject({
      venueId, redAthleteId: before.blueAthleteId, blueAthleteId: before.redAthleteId,
      scoreboardRevision: before.scoreboardRevision + 1,
    });
    await prisma.$transaction(async tx => {
      // Проверка внешнего ключа при переносе совместима с блокировкой ковра на пульте.
      await tx.$queryRaw`SELECT id FROM "Venue" WHERE id = ${other} FOR NO KEY UPDATE`;
      expect((await send(path, 'PATCH', { venueId: other, red: blue, blue: red })).status).toBe(200);
    });
    expect(await prisma.bout.findUniqueOrThrow({ where: { id: boutId } })).toMatchObject({
      venueId: other, redAthleteId: before.blueAthleteId, blueAthleteId: before.redAthleteId,
      scoreboardRevision: before.scoreboardRevision + 2,
    });
  });

  it('в «Секретаре» после старта или итога без старта сохраняет пару и ковёр, но разрешает править вес', async () => {
    const { eventId, venueId, other, boutId, path } = await scheduledBout();
    const pair = { venueId, red, blue };
    const now = new Date();
    await prisma.event.update({
      where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1', secretaryStartedAt: now },
    });
    const substitute = { athlete: { ...red.athlete, lastName: 'Запасной' } };
    for (const timing of [
      { startedAt: now, endedAt: null },
      { startedAt: now, endedAt: now },
      { startedAt: null, endedAt: now },
    ]) {
      const current = await prisma.bout.update({ where: { id: boutId }, data: timing });
      for (const change of [{ venueId: other }, { red: substitute }, { blue: substitute }, { red: blue, blue: red }]) {
        expect((await send(path, 'PATCH', { ...pair, ...change })).status).toBe(409);
      }
      const edit = { ...pair, red: { athleteId: current.redAthleteId }, weightClass: '67 кг' };
      expect((await send(path, 'PATCH', edit)).status).toBe(200);
      expect(await prisma.bout.findUniqueOrThrow({ where: { id: boutId } })).toEqual({ ...current, weightClass: '67 кг' });
    }
    expect(await prisma.athlete.count({ where: { orgId, lastName: substitute.athlete.lastName } })).toBe(0);
  });

  it('показывает подписи быстрой схватки без профилей и запрещает подменять пару через расписание', async () => {
    const eventId = await create(studioUrl, input);
    const studio = `${studioUrl}/${eventId}`;
    const venueId = await create(studio + '/venues', { number: 1 });
    const now = new Date();
    await prisma.event.update({
      where: { id: eventId }, data: { publishedAt: now, startedAt: now, secretaryProfile: 'greco-roman-v1', secretaryStartedAt: now },
    });
    const bout = await prisma.bout.create({
      data: { eventId, venueId, startedAt: now, quickStart: true, redLabel: '№ 17' },
    });
    const path = `${studio}/bouts/${bout.id}`;
    expect(await (await send(studio, 'GET')).json()).toMatchObject({
      bouts: [{ quickStart: true, redLabel: '№ 17', blueLabel: null, red: null, blue: null, status: 'live' }],
    });
    expect((await send(path, 'PATCH', { venueId, red, blue })).status).toBe(409);
    expect((await send(path, 'DELETE')).status).toBe(409);
    expect(await prisma.bout.findUniqueOrThrow({ where: { id: bout.id } })).toEqual(bout);
  });

  it('повторно проверяет состав пары, если «Секретарь» запускает схватку одновременно с правкой', async () => {
    const { eventId, venueId, boutId, path } = await scheduledBout();
    const { request, started } = await prisma.$transaction(async tx => {
      const now = new Date();
      await tx.event.update({
        where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1', secretaryStartedAt: now },
      });
      const started = await tx.bout.update({ where: { id: boutId }, data: { startedAt: now } });
      const request = send(path, 'PATCH', { venueId, red: blue, blue: red });
      // Завершаем старт только после того, как правка дошла до блокировки в PostgreSQL.
      for (let i = 0; i < 100; i++) {
        const waiting = await tx.$queryRaw<{ pid: number }[]>`
          SELECT waiter.pid FROM pg_locks waiter JOIN pg_locks held USING (transactionid)
          WHERE held.pid = pg_backend_pid() AND NOT waiter.granted
        `;
        if (waiting.length) return { request, started };
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('Правка не дождалась блокировки старта');
    });
    expect((await request).status).toBe(409);
    expect(await prisma.bout.findUniqueOrThrow({ where: { id: boutId } })).toEqual(started);
  });

  it('без профиля «Секретаря» после старта по-прежнему можно править участников, но нельзя сменить ковёр', async () => {
    const { venueId, other, boutId, path } = await scheduledBout();
    const started = await prisma.bout.update({ where: { id: boutId }, data: { startedAt: new Date() } });
    expect((await send(path, 'PATCH', { venueId: other, red, blue })).status).toBe(409);
    expect((await send(path, 'PATCH', { venueId, red: blue, blue: red })).status).toBe(200);
    expect(await prisma.bout.findUniqueOrThrow({ where: { id: boutId } })).toMatchObject({
      redAthleteId: started.blueAthleteId, blueAthleteId: started.redAthleteId,
      scoreboardRevision: started.scoreboardRevision,
    });
  });

  it('держит афишу в черновике, проверяет загрузку и удаляет файлы перед удалением записей', async () => {
    const discipline = 'Вольная борьба';
    const id = await create(studioUrl, { ...input, discipline });
    const card = async (token = organizer) => {
      const page = await (await send(studioUrl, 'GET', undefined, token)).json();
      return page.items.find(item => item.id === id);
    };
    expect(await card()).toMatchObject({ sport: input.sport, discipline, posterUrl: null });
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
    const item = await card();
    expect(item).toMatchObject({ sport: input.sport, discipline, posterUrl: '/api' + path });
    expect(item).not.toHaveProperty('posterPath');
    expect(item).not.toHaveProperty('bouts');
    expect(await card(outsider)).toBeUndefined();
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

  it('публикует одного партнёра на турнир и защищает логотип черновика', async () => {
    const id = await create(studioUrl, input);
    const studio = `${studioUrl}/${id}`;
    const audience = `${publicUrl}/${id}`;
    const logo = await sharp({ create: { width: 20, height: 10, channels: 3, background: '#0c7561' } }).png().toBuffer();
    const partner = `${studio}/partner`;
    const site = 'https://partner.example/club';

    function save(link: string, bytes?: Uint8Array, token = organizer, text = 'Партнёр турнира') {
      const body = new FormData();
      body.set('text', text);
      body.set('link', link);
      if (bytes) body.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'logo.png');
      return fetch(base + partner, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body });
    }

    expect((await save(site, logo, outsider)).status).toBe(404);
    expect((await save(site, logo, viewer)).status).toBe(403);
    expect((await save(site)).status).toBe(400);
    expect((await save('javascript:alert(1)', logo)).status).toBe(400);
    expect((await save('//partner.example', logo)).status).toBe(400);
    expect((await save(site, logo, organizer, 'Две\nстроки')).status).toBe(400);
    expect((await save(site, new Uint8Array(2 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await save(site, new Uint8Array([0, 0]))).status).toBe(415);
    expect((await save(site, logo.subarray(0, 8))).status).toBe(400);
    const saved = await save(site, logo);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ text: 'Партнёр турнира', link: site, logoUrl: `/api${partner}/logo` });
    const key = (await prisma.event.findUniqueOrThrow({ where: { id } })).partnerLogoPath!;
    expect(images.has(key)).toBe(true);
    expect((await send(`${partner}/logo`, 'GET', undefined, outsider)).status).toBe(404);
    expect((await send(`${partner}/logo`, 'GET')).headers.get('Content-Type')).toContain('image/jpeg');
    expect((await fetch(`${base}${audience}/partner/logo`)).status).toBe(404);

    const venueId = await create(studio + '/venues', { number: 1 });
    await create(studio + '/bouts', { venueId, red, blue });
    expect((await send(studio + '/publish', 'POST')).status).toBe(200);

    const updatedLink = '/watch/partner/club';
    expect((await save(updatedLink)).status).toBe(200);
    expect((await prisma.event.findUniqueOrThrow({ where: { id } })).partnerLogoPath).toBe(key);
    const event = await fetch(base + audience).then((response) => response.json());
    expect(event.partner).toEqual({ text: 'Партнёр турнира', link: updatedLink, logoUrl: `/api${audience}/partner/logo` });
    expect(event).not.toHaveProperty('partnerLogoPath');
    expect((await fetch(`${base}${audience}/partner/logo`)).headers.get('Content-Type')).toContain('image/jpeg');

    s3.putObject.mockRejectedValueOnce(new Error('S3 unavailable'));
    expect((await save(site, logo)).status).toBe(500);
    expect((await prisma.event.findUniqueOrThrow({ where: { id } })).partnerLink).toBe(updatedLink);
    expect(images.has(key)).toBe(true);
    expect((await save(site, logo)).status).toBe(200);
    const replacementKey = (await prisma.event.findUniqueOrThrow({ where: { id } })).partnerLogoPath!;
    expect(replacementKey).not.toBe(key);
    expect(images.has(key)).toBe(false);
    expect((await send(partner, 'DELETE', undefined, outsider)).status).toBe(404);
    expect((await send(partner, 'DELETE')).status).toBe(204);
    expect(images.has(replacementKey)).toBe(false);
    expect((await fetch(base + audience).then((response) => response.json())).partner).toBeNull();
    expect((await fetch(`${base}${audience}/partner/logo`)).status).toBe(404);
    expect((await save(site, logo)).status).toBe(200);
    const finalKey = (await prisma.event.findUniqueOrThrow({ where: { id } })).partnerLogoPath!;
    expect((await send(studio, 'DELETE')).status).toBe(204);
    expect(images.has(finalKey)).toBe(false);
  });

  it('выбирает реальные действия и показывает их только с актуальной публичной записью', async () => {
    const id = await create(studioUrl, input);
    const venueId = await create(`${studioUrl}/${id}/venues`, { number: 1, streamId: fullStreamId });
    const boutId = await create(`${studioUrl}/${id}/bouts`, { venueId, red, blue });
    const emptyBoutId = await create(`${studioUrl}/${id}/bouts`, { venueId, red, blue });
    const studio = `${studioUrl}/${id}/bouts/${boutId}/highlights`;
    const audience = `${publicUrl}/${id}/bouts/${boutId}/highlights`;
    const startedAt = new Date('2026-12-10T09:00:00Z');
    const endedAt = new Date('2026-12-10T09:01:00Z');
    const time = (second: number) => new Date(startedAt.getTime() + second * 1000);
    await prisma.bout.updateMany({ where: { id: { in: [boutId, emptyBoutId] } }, data: { startedAt, endedAt } });
    const actions = [
      { id: 'one-early', second: 2, red: 1, blue: 0 },
      { id: 'five', second: 12, red: 0, blue: 5 },
      { id: 'three', second: 20, red: 3, blue: 0 },
      { id: 'one-a', second: 24, red: 1, blue: 0 },
      { id: 'one-b', second: 30, red: 1, blue: 0 },
      { id: 'one-c', second: 33, red: 1, blue: 0 },
      { id: 'one-late', second: 58, red: 1, blue: 0 },
      { id: 'two-corners', second: 34, red: 100, blue: 100 },
      { id: 'correction', second: 40, red: -1, blue: 0 },
      { id: 'undone', second: 45, red: 0, blue: 100 },
      { id: 'late', second: 64, red: 100, blue: 0 },
      { id: 'finish', second: 60, red: 100, blue: 0, kind: 'finish' },
    ];
    await prisma.boutScoreAction.createMany({ data: actions.map((action, index) => ({
      id: action.id, boutId, source: 'studio', kind: action.kind ?? 'score', revision: index + 1,
      before: { redScore: 4, blueScore: 1 }, after: { redScore: 4 + action.red, blueScore: 1 + action.blue },
      createdAt: time(action.second),
    })) });
    await prisma.boutScoreAction.create({
      data: { boutId, source: 'studio', kind: 'undo', revision: actions.length + 1, undoesActionId: 'undone',
        before: { redScore: 4, blueScore: 101 }, after: { redScore: 4, blueScore: 1 }, createdAt: time(46) },
    });
    expect((await fetch(base + audience)).status).toBe(404);
    expect((await send(studio, 'GET', undefined, outsider)).status).toBe(404);
    expect((await send(studio, 'PUT', { actionIds: ['one-late'] }, outsider)).status).toBe(404);
    expect((await send(studio, 'PUT', {})).status).toBe(400);
    expect((await send(studio, 'PUT', { actionIds: ['one-late', 'one-late'] })).status).toBe(400);
    expect((await send(studio, 'PUT', { actionIds: ['undone'] })).status).toBe(400);
    const initial = await send(studio, 'GET').then((response) => response.json());
    expect(initial.candidates).toHaveLength(7);
    expect(initial.highlights.map(({ actionId }) => actionId)).toEqual(['five', 'three', 'one-early', 'one-a', 'one-b', 'one-c']);
    expect(initial.highlights[0]).toEqual({
      actionId: 'five', corner: 'blue', points: 5, startsAt: time(2).toISOString(), endsAt: time(17).toISOString(),
    });
    expect(initial.highlights[2].startsAt).toBe(startedAt.toISOString());
    expect((await send(`${studioUrl}/${id}/publish`, 'POST')).status).toBe(200);
    const publicHighlights = () => fetch(base + audience).then((response) => response.json());
    expect(await publicHighlights()).toEqual({ recordingAvailable: false, highlights: [] });

    const broadcast = await prisma.broadcast.create({ data: { streamId: fullStreamId, title: 'Эфир ковра', startedAt, endedAt } });
    await prisma.boutRecording.createMany({
      data: [boutId, emptyBoutId].map((id) => ({
        boutId: id, broadcastId: broadcast.id, startedAt, endedAt, manifestPath: 'bout-recordings/fixture/index.m3u8',
      })),
    });
    expect(await publicHighlights()).toEqual({ recordingAvailable: true, highlights: initial.highlights });
    const empty = await fetch(base + `${publicUrl}/${id}/bouts/${emptyBoutId}/highlights`).then((response) => response.json());
    expect(empty).toEqual({ recordingAvailable: true, highlights: [] });

    expect((await send(studio, 'PUT', { actionIds: ['one-late'] })).status).toBe(200);
    expect(await publicHighlights()).toEqual({ recordingAvailable: true, highlights: [{
      actionId: 'one-late', corner: 'red', points: 1, startsAt: time(48).toISOString(), endsAt: endedAt.toISOString(),
    }] });
    expect((await send(studio, 'PUT', { actionIds: [] })).status).toBe(200);
    expect(await publicHighlights()).toEqual({ recordingAvailable: true, highlights: [] });
    expect((await send(studio, 'PUT', { actionIds: null })).status).toBe(200);
    expect(await publicHighlights()).toEqual({ recordingAvailable: true, highlights: initial.highlights });

    await prisma.boutRecording.updateMany({
      where: { boutId }, data: { manifestPath: `bout-recordings/fixture/partial-${time(14).getTime()}.m3u8` },
    });
    expect(await publicHighlights()).toEqual({ recordingAvailable: true, highlights: [
      { ...initial.highlights[0], endsAt: time(14).toISOString() }, initial.highlights[2],
    ] });
    const cards = await fetch(`${base}${publicUrl}/${id}/bouts`).then(response => response.json());
    const interrupted = cards.items.find((item: { id: string }) => item.id === boutId);
    expect(interrupted.endedAt).toBe(endedAt.toISOString());
    expect(interrupted.recording).toMatchObject({
      partial: true, hlsUrl: `/api/v1/public/events/${id}/bouts/${boutId}/recording/${endedAt.getTime()}/vod.m3u8`,
    });
    expect(JSON.stringify(interrupted.recording)).not.toContain('fixture');

    await prisma.stream.update({ where: { id: fullStreamId }, data: { isPublic: false } });
    expect(await publicHighlights()).toEqual({ recordingAvailable: false, highlights: [] });
    await prisma.stream.update({ where: { id: fullStreamId }, data: { isPublic: true } });
    await prisma.bout.update({ where: { id: boutId }, data: { endedAt: time(59) } });
    expect(await publicHighlights()).toEqual({ recordingAvailable: false, highlights: [] });
  });

  it('сохраняет только свои публичные потоки в общем виде', async () => {
    const path = '/v1/org/overview-layout';
    const layout = { preset: 'lead', order: [compositeStreamId, fullStreamId] };
    expect((await send(path, 'PUT', layout, viewer)).status).toBe(403);
    expect((await send(path, 'PUT', layout, outsider)).status).toBe(404);
    expect((await send(path, 'PUT', { ...layout, order: [fullStreamId, fullStreamId] })).status).toBe(400);
    expect((await send(path, 'PUT', { ...layout, preset: 'other' })).status).toBe(400);
    expect((await send(path, 'PUT', layout)).status).toBe(204);
    expect((await (await send('/v1/org/me', 'GET')).json()).overviewLayout).toEqual(layout);
  });

  it('раскладка турнира сохраняет номера ковров и исключает чужие и удалённые ковры', async () => {
    const id = await create(studioUrl, input);
    const studio = studioUrl + '/' + id;
    const one = await create(studio + '/venues', { number: 1, streamId: fullStreamId });
    const two = await create(studio + '/venues', { number: 2 });
    const otherEvent = await create(studioUrl, input);
    const other = await create(studioUrl + '/' + otherEvent + '/venues', { number: 3 });
    await create(studio + '/bouts', { venueId: one, red, blue });
    expect((await send(studio + '/publish', 'POST')).status).toBe(200);
    const path = studio + '/multiview-layout';
    const tiles = [{ id: two, score: 'hidden' }, { id: one, score: 'overlayTop' }];
    const layout = { preset: 'row', panel: 'left', tiles };
    expect((await send(path, 'PUT', layout, outsider)).status).toBe(404);
    expect((await send(path, 'PUT', { ...layout, tiles: [{ id: other, score: 'above' }] })).status).toBe(404);
    expect((await send(path, 'PUT', { ...layout, tiles: [tiles[0], tiles[0]] })).status).toBe(400);
    expect((await send(path, 'PUT', { ...layout, tiles: [{ id: one, score: 'oops' }] })).status).toBe(400);
    expect((await send(path, 'PUT', layout)).status).toBe(204);
    const event = await (await send(studio, 'GET')).json();
    expect(event.multiviewLayout).toEqual(layout);
    expect(event.venues).toMatchObject([{ id: one, number: 1, streamId: fullStreamId }, { id: two, number: 2 }]);
    const read = async () => (await (await fetch(base + publicUrl + '/' + id)).json()).multiviewLayout;
    expect(await read()).toEqual(layout);
    expect((await send(studio + '/venues/' + two, 'DELETE')).status).toBe(204);
    expect(await read()).toEqual({ ...layout, tiles: [tiles[1]] });
  });

  describe('передача турнира в исполнение', () => {
    const invitations = studioUrl + '/executor-invitations';
    const nickname = 'Тренер & помощник';
    const inboxUrl = '/v1/me/executor-invitations';
    const inbox = async (session: string) => (await send(inboxUrl, 'GET', undefined, session)).json();
    const acceptId = (session: string, invitationId: string) => send(inboxUrl + '/accept', 'POST', { invitationId }, session);
    const accept = (session: string, token: string) =>
      send('/v1/me/executor-invitations/accept', 'POST', { token, requestAccess: true }, session);
    const list = async (session: string) => (await send(studioUrl, 'GET', undefined, session)).json();
    const sessions = () => app.get(AccountSessionsService);

    let serial = 1;
    async function personal(consent = true) {
      const createdAt = new Date();
      const publicId = generateAccountPublicId('643', createdAt, serial++);
      const account = await prisma.account.create({ data: {
        createdAt, publicId, publicProfile: true,
        email: randomUUID() + '@example.test', passwordHash: 'fixture', displayName: nickname,
        emailVerifiedAt: new Date(), consentAt: consent ? new Date() : null, consentVersion,
      } });
      const { accessToken } = await sessions().open(account.id, account.credentialVersion);
      return { id: account.id, session: accessToken, publicId, email: account.email };
    }

    const accessUrl = '/v1/org/executors';
    const access = async (session = organizer) => (await send(accessUrl, 'GET', undefined, session)).json();
    const grant = (eventId: string, canAssignSecretaries = false) => ({ eventId, canAssignSecretaries });
    async function invite(eventId?: string, selection?: object) {
      const response = await send(invitations, 'POST', { nickname: '  ' + nickname + ' ', eventId, ...selection });
      expect(response.status).toBe(201);
      expect(response.headers.get('cache-control')).toContain('no-store');
      const { id, link, expiresAt } = await response.json();
      const url = new URL(link);
      const params = new URLSearchParams(url.hash.slice(1));
      expect(url.pathname).toBe('/profile');
      expect(url.search).toBe('');
      expect(params.get('nickname')).toBe(nickname);
      expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
      const token = params.get('executorInvitation')!;
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      return { id, token };
    }

    async function approve(publicId: string) {
      const person = (await access()).executors.find(row => row.requestedBy?.publicId === publicId);
      expect(person).toBeDefined();
      return send(accessUrl + '/' + person.id + '/approve', 'POST', { version: person.version });
    }

    it('принимает только первую заявку по ссылке на черновик, ждёт организатора и не раскрывает данные', async () => {
      for (const body of [{ nickname: '  ' }, { nickname: 'a'.repeat(81) }, { nickname, eventId: null }]) {
        expect((await send(invitations, 'POST', body)).status).toBe(400);
      }
      const { id, token } = await invite();
      const path = studioUrl + '/' + id;
      const created = await prisma.event.findUniqueOrThrow({ where: { id } });
      expect(created).toMatchObject({ title: '', publishedAt: null, orgId });
      const pending = await prisma.studioExecutor.findFirstOrThrow({ where: { orgId, events: { some: { eventId: id } } } });
      expect(pending).toMatchObject({ accountId: null, nickname });
      expect(pending.tokenHash).toBeNull();
      const invitation = await prisma.executorInvitation.findUniqueOrThrow({ where: { executorId: pending.id } });
      expect(invitation.tokenHash).not.toBe(token);
      const ownerPage = await list(organizer);
      expect(ownerPage.items.find(row => row.id === id).execution).toMatchObject({ nickname, pending: true });
      expect(JSON.stringify(ownerPage)).not.toContain(token);
      expect((await fetch(base + publicUrl + '/' + id)).status).toBe(404);

      const accounts = await Promise.all([personal(), personal()]);
      expect((await accept((await personal(false)).session, token)).status).toBe(403);
      expect((await accept(organizer, token)).status).toBe(403);
      expect((await list(accounts[0].session)).items).toEqual([]);
      expect(await (await send(inboxUrl + '/preview', 'POST', { token }, accounts[0].session)).json()).toEqual({
        displayName: nickname, publicId: accounts[0].publicId,
        orgName: 'owner', open: true, expiresAt: pending.expiresAt.toISOString(),
      });
      expect((await acceptId(accounts[0].session, invitation.id)).status).toBe(404);
      const legacy = await send(inboxUrl + '/accept', 'POST', { token }, accounts[0].session);
      expect(legacy.status).toBe(409);
      expect(await legacy.text()).toContain('Откройте приглашение на сайте');
      const paused = jest.replaceProperty(process, 'env', { ...process.env, ACCOUNT_INVITATIONS_PAUSED: 'true' });
      try {
        expect((await accept(accounts[0].session, token)).status).toBe(503);
        expect((await send(invitations, 'POST', { nickname }, organizer)).status).toBe(503);
      } finally { paused.restore(); }
      const results = await Promise.all(accounts.map(({ session }) => accept(session, token)));
      expect(results.map(r => r.status).sort()).toEqual([200, 404]);
      const first = results.findIndex(r => r.ok);
      expect(await results[first].json()).toEqual({ id: invitation.id, section: 'requested' });
      const { id: accountId, session, publicId } = accounts[first];
      expect((await send(path, 'GET', undefined, session)).status).toBe(404);
      expect(await inbox(session)).toEqual({ assignments: [], invitations: [{
        id: invitation.id, orgName: 'owner', nickname: '', status: 'requested',
        events: [], streams: [], expiresAt: pending.expiresAt.toISOString(),
      }] });
      const request = (await access()).executors.find(row => row.id === pending.id);
      expect(request).toMatchObject({ requestedBy: { publicId, displayName: nickname }, accountId: null });
      const approval = accessUrl + '/' + pending.id + '/approve';
      expect((await send(approval, 'POST', { version: pending.version })).status).toBe(409);
      expect((await send(approval, 'POST', { version: request.version }, outsider)).status).toBe(404);
      expect((await approve(publicId)).status).toBe(204);
      expect((await send(approval, 'POST', { version: request.version })).status).toBe(409);
      expect((await accept(session, token)).status).toBe(404);
      expect((await send(path, 'GET', undefined, accounts[1 - first].session)).status).toBe(404);
      expect((await sessions().open(accountId, 0)).account.hasDelegatedEvents).toBe(true);
      expect(await list(session)).toMatchObject({
        delegated: true, organizations: [{ id: orgId, name: 'owner' }],
        items: [{ id, orgName: 'owner', execution: { nickname, pending: false, expiresAt: null } }],
      });
      expect((await (await send(studioUrl + '?orgId=' + orgId, 'GET', undefined, session)).json()).items).toHaveLength(1);
      expect((await (await send(studioUrl + '?orgId=unknown', 'GET', undefined, session)).json()).items).toEqual([]);
      expect((await send(path + '/executor', 'DELETE', undefined, outsider)).status).toBe(404);
      expect((await send(path + '/executor', 'DELETE')).status).toBe(204);
      expect((await send(path, 'PATCH', input, session)).status).toBe(404);
      expect((await sessions().open(accountId, 0)).account.hasDelegatedEvents).toBeFalsy();
      expect((await send(path, 'GET')).status).toBe(200);
    });

    it('заменяет и отзывает приглашения, отклоняет просроченные ссылки и отключённые организации', async () => {
      const { session, publicId } = await personal();
      const id = await create(studioUrl, input);
      const path = studioUrl + '/' + id;
      expect((await send(invitations, 'POST', { eventId: id, nickname }, outsider)).status).toBe(404);
      const old = await invite(id);
      const executor = (await access()).executors.find(row => row.events.some(item => item.eventId === id));
      const personPath = accessUrl + '/' + executor.id;
      const changes = { nickname: 'Новый', version: executor.version, events: [grant(id)], streamIds: [fullStreamId] };
      expect((await send(personPath, 'PATCH', changes, outsider)).status).toBe(404);
      const { invitation: fresh } = await (await send(personPath, 'PATCH', changes)).json();
      const params = new URLSearchParams(new URL(fresh.link).hash.slice(1));
      expect(params.get('nickname')).toBe('Новый');
      const token = params.get('executorInvitation')!;
      expect((await accept(session, old.token)).status).toBe(404);
      expect((await accept(session, token)).status).toBe(200);
      expect((await approve(publicId)).status).toBe(204);
      expect((await send(personPath, 'PATCH', changes)).status).toBe(409);
      expect((await send(personPath + '?version=' + (executor.version + 1), 'DELETE')).status).toBe(409);
      expect((await send(path + '/executor', 'DELETE')).status).toBe(204);
      expect((await send(path, 'GET', undefined, session)).status).toBe(404);
      const cancelled = await invite(id);
      expect((await send(path + '/executor', 'DELETE')).status).toBe(204);
      expect((await accept(session, cancelled.token)).status).toBe(404);
      const expired = await invite(id);
      await prisma.studioExecutor.updateMany({
        where: { orgId, events: { some: { eventId: id } } }, data: { expiresAt: new Date(0) },
      });
      expect((await accept(session, expired.token)).status).toBe(404);
      expect((await list(organizer)).items.find(row => row.id === id).executions).toEqual([]);
      const inactive = await invite(id);
      await prisma.organization.update({ where: { id: orgId }, data: { isActive: false } });
      try {
        expect((await accept(session, inactive.token)).status).toBe(404);
      } finally {
        await prisma.organization.update({ where: { id: orgId }, data: { isActive: true } });
      }
    });

    it('даёт ИИ отдельно на черновик и выбранный турнир, сохраняет выбор старого клиента и позволяет отозвать', async () => {
      const me = await personal();
      const one = await create(studioUrl, input);
      const two = await create(studioUrl, input);
      const events = [{ ...grant(one), canUseAssistant: true }, grant(two, true)];
      const { token } = await invite(undefined, { events, createDraft: true, draftCanUseAssistant: true });
      expect((await accept(me.session, token)).status).toBe(200);
      expect((await approve(me.publicId)).status).toBe(204);
      const person = (await access()).executors.find(row => row.accountId === me.id);
      const path = accessUrl + '/' + person.id;
      const draft = person.events.find(e => e.eventId !== one && e.eventId !== two);
      expect(draft).toMatchObject({ canAssignSecretaries: false, canUseAssistant: true });
      expect(person.events).toContainEqual({ ...grant(two, true), canUseAssistant: false });
      expect((await list(me.session)).items.find(item => item.id === one).executions[0])
        .toMatchObject({ canAssignSecretaries: false, canUseAssistant: true });
      const patch = (version: number, rights: object[]) => send(path, 'PATCH', { nickname, version, events: rights });
      expect((await patch(person.version, [grant(one, true), grant(two), draft])).status).toBe(200);
      const saved = (await access()).executors.find(row => row.id === person.id);
      expect(saved.events).toContainEqual({ ...grant(one, true), canUseAssistant: true });
      const paused = jest.replaceProperty(process, 'env', { ...process.env, ACCOUNT_INVITATIONS_PAUSED: 'true' });
      try {
        expect((await patch(saved.version, [{ ...grant(two), canUseAssistant: true }])).status).toBe(503);
        expect((await patch(saved.version, [{ ...grant(one, true), canUseAssistant: false }, draft])).status).toBe(200);
      } finally { paused.restore(); }
      expect((await access()).executors.find(row => row.id === person.id).events)
        .toContainEqual({ ...grant(one, true), canUseAssistant: false });
    });

    it('показывает организатору всех исполнителей и изменяет права по человеку, включая отзыв в открытой сессии', async () => {
      const first = await personal();
      const second = await personal();
      const one = await create(studioUrl, input);
      const two = await create(studioUrl, input);
      const a = await invite(undefined, { events: [grant(one), grant(two, true)], streamIds: [fullStreamId] });
      const b = await invite(undefined, { events: [grant(one, true)], streamIds: [compositeStreamId] });
      expect((await accept(first.session, a.token)).status).toBe(200);
      expect((await approve(first.publicId)).status).toBe(204);
      expect((await accept(second.session, b.token)).status).toBe(200);
      expect((await approve(second.publicId)).status).toBe(204);

      const directory = await access();
      const person = directory.executors.find(row => row.accountId === first.id);
      expect(person).toMatchObject({ displayName: nickname, streamIds: [fullStreamId] });
      expect(person.events).toEqual(expect.arrayContaining([
        { ...grant(one), canUseAssistant: false }, { ...grant(two, true), canUseAssistant: false },
      ]));
      expect(directory.streams.some(s => s.id === foreignStreamId)).toBe(false);
      expect(JSON.stringify(directory)).not.toMatch(/ingestKey|previewKey|tokenHash|passwordHash/);
      expect((await access(outsider)).executors).toHaveLength(0);
      expect((await send(accessUrl, 'GET', undefined, first.session)).status).toBe(403);
      expect((await list(organizer)).items.find(item => item.id === one).executions).toHaveLength(2);
      const mine = await list(first.session);
      expect(mine.hasDelegatedStreams).toBe(true);
      expect(mine.items).toHaveLength(2);
      expect(mine.items.find(item => item.id === one).executions).toHaveLength(1);
      expect(JSON.stringify(mine)).not.toContain(second.id);
      const path = studioUrl + '/' + one;
      expect((await send(path + '/executor', 'DELETE')).status).toBe(409);
      const personPath = accessUrl + '/' + person.id;
      const edit = { nickname: 'Ведущий', version: person.version, events: [grant(two)], streamIds: [] };
      expect((await send(personPath, 'PATCH', edit, outsider)).status).toBe(404);
      expect((await send(personPath + '?version=' + person.version, 'DELETE', undefined, outsider)).status).toBe(404);
      expect((await send(personPath, 'PATCH', edit, first.session)).status).toBe(403);
      expect((await send(personPath, 'PATCH', { ...edit, streamIds: [foreignStreamId] })).status).toBe(404);
      expect((await send(personPath, 'PATCH', edit)).status).toBe(200);
      expect((await send(personPath, 'PATCH', edit)).status).toBe(409);
      expect((await send(path, 'GET', undefined, first.session)).status).toBe(404);
      expect((await send(path, 'GET', undefined, second.session)).status).toBe(200);
      expect(await list(first.session)).toMatchObject({ items: [{ id: two, executions: [{ canAssignSecretaries: false }] }] });
      expect((await sessions().open(first.id, 0)).account.hasDelegatedStreams).toBeFalsy();
      expect((await send(personPath, 'DELETE')).status).toBe(400);
      expect((await send(personPath + '?version=' + person.version, 'DELETE')).status).toBe(409);
      expect((await send(personPath + '?version=' + (person.version + 1), 'DELETE')).status).toBe(204);
      expect((await list(first.session)).items).toHaveLength(0);
      expect((await list(second.session)).items).toHaveLength(1);
    });

    it('выдаёт одинаковые права по ID и почте один раз, не объединяет несовпадающие', async () => {
      const { id, session, email, publicId } = await personal();
      const eventId = await create(studioUrl, input);
      const body = { nickname, events: [], streamIds: [fullStreamId] };
      for (const recipient of [{ email }, { publicId }]) {
        const response = await send(invitations, 'POST', { ...body, ...recipient });
        expect(response.status).toBe(201);
        expect(await response.json()).toEqual({ id: expect.any(String), expiresAt: expect.any(String) });
      }
      const { invitations: both } = await inbox(session);
      expect(both).toHaveLength(2);
      const results = await Promise.all(both.map(row => acceptId(session, row.id)));
      for (const result of results) expect(await result.json()).toEqual({ id: fullStreamId, section: 'channels' });
      expect((await sessions().open(id, 0)).account).toMatchObject({ hasDelegatedStreams: true });
      expect((await list(session)).items).toEqual([]);
      const { token } = await invite(undefined, { events: [grant(eventId, true)], streamIds: [] });
      expect((await accept(session, token)).status).toBe(200);
      expect((await approve(publicId)).status).toBe(409);
      const cards = (await access()).executors.filter(row => row.accountId === id);
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ events: [], streamIds: [fullStreamId] });
    });

    it('принимает адресное приглашение только из нужного профиля и отвергает старую версию', async () => {
      const me = await personal();
      const other = await personal();
      const eventId = await create(studioUrl, input);
      const body = { nickname, events: [grant(eventId)], streamIds: [fullStreamId] };
      for (const recipient of [{ publicId: '000000000000000' }, { publicId: '' }, { publicId: me.publicId, email: me.email },
        { email: 'legacy@legacy.local' }, { publicId: null }]) {
        expect((await send(invitations, 'POST', { ...body, ...recipient })).status).toBe(400);
      }
      await prisma.account.update({ where: { id: other.id }, data: { publicProfile: false } });
      expect((await send(invitations, 'POST', { ...body, publicId: other.publicId })).status).toBe(404);
      const publicId = me.publicId.match(/.{3}/g).join(' ');
      expect((await send(invitations, 'POST', { ...body, publicId })).status).toBe(201);
      const [old] = (await inbox(me.session)).invitations;
      expect(old).toMatchObject({
        nickname, status: 'pending', orgName: 'owner', events: [{ id: eventId, canAssignSecretaries: false }],
        streams: [{ id: fullStreamId }],
      });
      expect((await inbox(other.session)).invitations).toHaveLength(0);
      expect((await acceptId(other.session, old.id)).status).toBe(404);
      expect((await send(inboxUrl + '/' + old.id + '/decline', 'POST', {}, other.session)).status).toBe(404);
      const pending = (await access()).executors.find(row => row.publicId === me.publicId);
      expect(pending).toMatchObject({ accountId: null, invitationType: 'publicId', displayName: nickname });
      expect(JSON.stringify(pending)).not.toContain(me.email);
      const changed = await send(accessUrl + '/' + pending.id, 'PATCH', {
        ...body, events: [{ ...grant(eventId, true), canUseAssistant: true }], version: pending.version,
      });
      expect(changed.status).toBe(200);
      expect((await changed.json()).invitation.link).toBeUndefined();
      expect((await acceptId(me.session, old.id)).status).toBe(404);
      const [updated] = (await inbox(me.session)).invitations;
      expect(updated.events[0]).toMatchObject({ canAssignSecretaries: true, canUseAssistant: true });
      expect((await send(inboxUrl + '/' + updated.id + '/decline', 'POST', {}, me.session)).status).toBe(204);
      expect((await acceptId(me.session, updated.id)).status).toBe(404);
      expect((await send(invitations, 'POST', { ...body, publicId })).status).toBe(201);
      const [fresh] = (await inbox(me.session)).invitations;
      const results = await Promise.all([acceptId(me.session, fresh.id), acceptId(me.session, fresh.id)]);
      expect(results.map(r => r.status).sort()).toEqual([200, 404]);
      expect((await list(me.session)).items).toHaveLength(1);
      expect((await inbox(me.session)).invitations).toEqual([]);
    });

    it('письмо привязано к подтверждённому адресу, неизвестный адрес не отличается в ответе, ошибка доставки закрывает ссылку', async () => {
      const me = await personal();
      const other = await personal();
      const eventId = await create(studioUrl, input);
      const body = { nickname, events: [grant(eventId)] };
      const tokenFromMail = () => {
        const link = mail.sendTo.mock.calls.at(-1)[2].split('\n').at(-1);
        return new URLSearchParams(new URL(link).hash.slice(1)).get('executorInvitation');
      };
      await prisma.account.update({ where: { id: me.id }, data: { publicProfile: false } });
      for (const email of ['new-account@example.test', me.email.toUpperCase()]) {
        const result = await send(invitations, 'POST', { ...body, email });
        expect(result.status).toBe(201);
        expect(await result.json()).toEqual({ id: eventId, expiresAt: expect.any(String) });
        expect(mail.sendTo.mock.calls.at(-1)[0]).toBe(email.toLowerCase());
      }
      const token = tokenFromMail();
      const acceptMail = (session: string, token: string) => send(inboxUrl + '/accept', 'POST', { token }, session);
      expect((await acceptMail(other.session, token)).status).toBe(404);
      expect((await send(inboxUrl + '/preview', 'POST', { token }, other.session)).status).toBe(404);
      expect((await accept(me.session, token)).status).toBe(409);
      expect((await list(me.session)).items).toHaveLength(0);
      expect((await acceptMail(me.session, token)).status).toBe(200);
      expect((await acceptMail(me.session, token)).status).toBe(404);
      await prisma.account.update({ where: { id: other.id }, data: { emailVerifiedAt: null } });
      expect((await send(invitations, 'POST', { ...body, email: other.email })).status).toBe(201);
      expect((await acceptMail(other.session, tokenFromMail())).status).toBe(401);
      await prisma.account.update({ where: { id: other.id }, data: { emailVerifiedAt: new Date() } });
      mail.sendTo.mockImplementationOnce(async () => {
        expect((await inbox(other.session)).invitations).toHaveLength(0);
        return false;
      });
      expect((await send(invitations, 'POST', { ...body, email: other.email })).status).toBe(503);
      expect((await acceptMail(other.session, tokenFromMail())).status).toBe(404);
      expect((await inbox(other.session)).invitations).toHaveLength(0);
    });

    it('отзыв заявки, отказ и перевыпуск закрывают старую ссылку без продления срока заявки', async () => {
      const me = await personal();
      const other = await personal();
      const eventId = await create(studioUrl, input);
      for (const action of ['withdraw', 'reject', 'reissue']) {
        const { token } = await invite(eventId);
        const row = (await access()).executors.find(e => e.events.some(x => x.eventId === eventId));
        const { id } = await (await accept(me.session, token)).json();
        const pending = (await access()).executors.find(e => e.id === row.id);
        expect(pending.expiresAt).toBe(row.expiresAt);
        const path = accessUrl + '/' + row.id;
        const version = pending.version;
        if (action === 'withdraw') {
          const withdraw = inboxUrl + '/' + id + '/withdraw';
          expect((await send(withdraw, 'POST', {}, other.session)).status).toBe(404);
          expect((await send(withdraw, 'POST', {}, me.session)).status).toBe(204);
        } else if (action === 'reject') {
          expect((await send(path + '/reject', 'POST', { version })).status).toBe(204);
        } else {
          const result = await send(path, 'PATCH', { nickname, version, events: [grant(eventId, true)] });
          expect((await result.json()).invitation.link).toBeTruthy();
        }
        expect((await send(path + '/approve', 'POST', { version })).status).toBe(action === 'reissue' ? 409 : 404);
        expect((await accept(other.session, token)).status).toBe(404);
        expect(await inbox(me.session)).toEqual({ assignments: [], invitations: [] });
      }
    });

    it('выход затрагивает только выбранную организацию и не позволяет вернуться по старой открытой ссылке', async () => {
      const me = await personal();
      const someone = await personal();
      const { publicId } = me;
      const eventId = await create(studioUrl, input);
      const old = await invite(eventId);
      for (const [actor, streamId] of [[organizer, fullStreamId], [outsider, foreignStreamId]]) {
        expect((await send(invitations, 'POST', { nickname, publicId, streamIds: [streamId] }, actor)).status).toBe(201);
        const [pending] = (await inbox(me.session)).invitations;
        expect((await acceptId(me.session, pending.id)).status).toBe(200);
      }
      const { assignments } = await inbox(me.session);
      expect(assignments).toHaveLength(2);
      const assignment = assignments.find(x => x.orgName === 'owner');
      const path = '/v1/me/executors/' + assignment.id + '?version=' + assignment.version;
      expect((await send(path, 'DELETE', undefined, someone.session)).status).toBe(404);
      const paused = jest.replaceProperty(process, 'env', { ...process.env, ACCOUNT_INVITATIONS_PAUSED: 'true' });
      try {
        expect((await send(path, 'DELETE', undefined, me.session)).status).toBe(204);
      } finally { paused.restore(); }
      expect((await accept(me.session, old.token)).status).toBe(404);
      expect((await inbox(me.session)).assignments).toMatchObject([{ orgName: 'other' }]);
      const fresh = await invite(eventId);
      expect((await accept(me.session, fresh.token)).status).toBe(200);
      expect((await approve(publicId)).status).toBe(204);
      expect((await inbox(me.session)).assignments).toHaveLength(2);
      const audit = await prisma.executorAudit.findMany({ where: { orgId, recipientId: me.id }, orderBy: { id: 'asc' } });
      expect(audit.map(x => x.kind)).toEqual(['invite', 'accept', 'leave', 'request', 'approve']);
      expect(JSON.stringify(audit.map(x => x.details))).not.toMatch(/token|email|password/i);
    });

    it('снятие права приглашать секретарей отзывает только незавершённые приглашения этого исполнителя в турнире', async () => {
      const me = await personal();
      const one = await create(studioUrl, input);
      const two = await create(studioUrl, input);
      const { token } = await invite(undefined, { events: [grant(one, true), grant(two, true)] });
      expect((await accept(me.session, token)).status).toBe(200);
      expect((await approve(me.publicId)).status).toBe(204);
      async function inviteSecretary(eventId: string, actorId = me.id, acceptedAt?: Date, issuerKind = 'executor') {
        return prisma.secretaryInvitation.create({ data: {
          eventId, email: randomUUID() + '@example.test', actorId, issuerKind, tokenHash: randomUUID(),
          acceptedAt, venues: [], expiresAt: new Date(Date.now() + 60_000),
        } });
      }
      const target = await inviteSecretary(one);
      const preserved = await Promise.all([
        inviteSecretary(two), inviteSecretary(one, orgId), inviteSecretary(one, me.id, new Date()),
        inviteSecretary(one, me.id, undefined, 'owner'),
      ]);
      const row = (await access()).executors.find(e => e.accountId === me.id);
      expect(row.pendingSecretaryInvitations).toHaveLength(2);
      expect(row.pendingSecretaryInvitations).toEqual(expect.arrayContaining([
        { eventId: one, count: 1 }, { eventId: two, count: 1 },
      ]));
      expect((await send(accessUrl + '/' + row.id, 'PATCH', {
        nickname, version: row.version, events: [grant(one), grant(two, true)],
      })).status).toBe(200);
      const get = (id: string) => prisma.secretaryInvitation.findUniqueOrThrow({ where: { id } });
      expect((await get(target.id)).revokedAt).not.toBeNull();
      for (const other of preserved) expect((await get(other.id)).revokedAt).toBeNull();
      expect(await prisma.secretaryAudit.findFirst({ where: { eventId: one, kind: 'cancel' } })).toMatchObject({
        actorId: orgId, details: { invitationId: target.id, executorId: row.id },
      });
    });

    it('не выдаёт частичный доступ после удаления одного из объектов', async () => {
      const me = await personal();
      const eventId = await create(studioUrl, input);
      const { token } = await invite(undefined, { events: [grant(eventId)], streamIds: [fullStreamId] });
      expect((await accept(me.session, token)).status).toBe(200);
      await prisma.event.delete({ where: { id: eventId } });
      expect((await approve(me.publicId)).status).toBe(409);
      expect((await inbox(me.session)).assignments).toHaveLength(0);
      expect((await sessions().open(me.id, 0)).account.hasDelegatedStreams).toBeFalsy();
    });

    it('при одновременном отзыве и принятии адресная карточка меняется только один раз', async () => {
      const me = await personal();
      const { publicId } = me;
      const body = { publicId, nickname, streamIds: [fullStreamId] };
      expect((await send(invitations, 'POST', body)).status).toBe(201);
      const [invitation] = (await inbox(me.session)).invitations;
      const card = (await access()).executors.find(row => row.publicId === publicId);
      const path = accessUrl + '/' + card.id + '?version=';
      const [acceptance, removal] = await Promise.all([
        acceptId(me.session, invitation.id), send(path + card.version, 'DELETE'),
      ]);
      if (acceptance.ok) {
        expect(removal.status).toBe(409);
        expect((await send(path + (card.version + 1), 'DELETE')).status).toBe(204);
      } else {
        expect(acceptance.status).toBe(404);
        expect(removal.status).toBe(204);
      }
      expect(await inbox(me.session)).toEqual({ invitations: [], assignments: [] });
      expect((await acceptId(me.session, invitation.id)).status).toBe(404);
    });

    it('ссылка из переноса с нулевой ревизией сохраняет срок и объекты, но не даёт прав без подтверждения', async () => {
      const me = await personal();
      const eventId = await create(studioUrl, input);
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 60_000);
      const previous = await prisma.studioExecutor.create({
        data: {
          orgId, nickname, expiresAt, events: { create: [grant(eventId, true)] },
          streams: { create: [{ streamId: compositeStreamId }] },
        },
      });
      await prisma.executorInvitation.create({ data: {
        id: previous.id, executorId: previous.id, actorId: orgId, tokenHash, issuedAtRevision: 0,
        eventCount: 1, streamCount: 1,
      } });
      expect(await prisma.studioExecutor.findUnique({ where: { tokenHash } })).toBeNull();
      expect(await (await accept(me.session, token)).json()).toEqual({ id: previous.id, section: 'requested' });
      const row = (await access()).executors.find(person => person.id === previous.id);
      expect(row).toMatchObject({
        accountId: null, expiresAt: expiresAt.toISOString(), events: [grant(eventId, true)], streamIds: [compositeStreamId],
      });
      expect((await inbox(me.session)).assignments).toHaveLength(0);
      expect((await approve(me.publicId)).status).toBe(204);
      expect((await inbox(me.session)).assignments).toMatchObject([{ id: previous.id }]);
    });

    it('повторно проверяет полномочия владельца при выдаче прав', async () => {
      const me = await personal();
      const previous = await personal();
      const org = await prisma.organization.create({
        data: { name: 'Проверка', slug: randomUUID(), passwordHash: 'fixture', ownerAccountId: previous.id },
      });
      const { accessToken } = await sessions().open(previous.id, 0);
      const context = await sessions().selectContext(await sessions().access(app.get(JwtService).verify(accessToken)), org.id);
      expect((await send(invitations, 'POST', {
        nickname, publicId: me.publicId, createDraft: true,
      }, context.accessToken)).status).toBe(201);
      const [invitation] = (await inbox(me.session)).invitations;
      await prisma.organization.update({ where: { id: org.id }, data: { ownerAccountId: null } });
      expect((await acceptId(me.session, invitation.id)).status).toBe(404);
      expect((await inbox(me.session)).assignments).toEqual([]);
    });

    it('атомарно отклоняет пустой, повторный и чужой выбор, включая смешанные списки', async () => {
      const id = await create(studioUrl, input);
      const other = await create(studioUrl, input, outsider);
      for (const body of [
        { events: [], streamIds: [] }, { events: [grant(id), grant(id)] }, { events: [null] },
        { events: [{ ...grant(id), canUseAssistant: 'false' }] }, { events: [{ ...grant(id), canUseAssistant: null }] },
        { createDraft: true, draftCanUseAssistant: 1 }, { events: [{ eventId: id, canAssignSecretaries: 'false' }] }, { streamIds: [fullStreamId, fullStreamId] },
        { eventId: id, events: [grant(other)] }, { streamIds: null }, { events: [{}] },
      ]) expect((await send(invitations, 'POST', { nickname, ...body })).status).toBe(400);
      for (const body of [
        { events: [grant(id), grant(other)] }, { streamIds: [fullStreamId, foreignStreamId], createDraft: true },
      ]) expect((await send(invitations, 'POST', { nickname, ...body })).status).toBe(404);
      expect(await prisma.executorEvent.count({ where: { eventId: id } })).toBe(0);
    });

    it('не раскрывает и не позволяет поменять источник ковра без явного доступа к трансляции', async () => {
      const { id: accountId, session, publicId } = await personal();
      const id = await create(studioUrl, input);
      const path = studioUrl + '/' + id;
      const venue = await create(path + '/venues', { number: 1, streamId: compositeStreamId, quad: 1 });
      const { token } = await invite(undefined, { events: [grant(id)], streamIds: [fullStreamId] });
      expect((await accept(session, token)).status).toBe(200);
      expect((await approve(publicId)).status).toBe(204);
      const data = await (await send(path, 'GET', undefined, session)).json();
      expect(data.venues).toEqual([expect.objectContaining({ streamLocked: true, streamId: null, quad: null })]);
      const venuePath = path + '/venues/' + venue;
      expect((await send(venuePath, 'PATCH', { number: 2, streamId: null }, session)).status).toBe(403);
      expect((await send(venuePath, 'DELETE', undefined, session)).status).toBe(403);
      expect((await send(venuePath, 'PATCH', { number: 2 }, session)).status).toBe(200);
      expect(await prisma.venue.findUnique({ where: { id: venue } })).toMatchObject({ streamId: compositeStreamId, quad: 1 });
      const invited = await create(path + '/venues', { number: 4 });
      await prisma.secretaryInvitation.create({ data: {
        eventId: id, email: 'secretary@example.test', actorId: orgId, tokenHash: randomUUID(),
        venues: [{ id: invited, version: 0 }], expiresAt: new Date(Date.now() + 60_000),
      } });
      expect((await send(path + '/venues/' + invited, 'DELETE', undefined, session)).status).toBe(403);
      const assigned = await create(path + '/venues', { number: 3 });
      await prisma.venue.update({ where: { id: assigned }, data: { secretaryAccountId: accountId } });
      expect((await send(path + '/venues/' + assigned, 'DELETE', undefined, session)).status).toBe(403);
    });

    it('позволяет подготовить и опубликовать только переданный турнир, скрывает личность исполнителя от зрителя', async () => {
      const { id: accountId, session, publicId } = await personal();
      const { id, token } = await invite(undefined, { createDraft: true, events: [], streamIds: [fullStreamId] });
      const other = await create(studioUrl, input);
      const path = studioUrl + '/' + id;
      const read = (url: string) => send(url, 'GET', undefined, session);
      expect((await accept(session, token)).status).toBe(200);
      expect((await approve(publicId)).status).toBe(204);
      await prisma.studioDraftChat.create({ data: { eventId: id, messages: [{ role: 'user', content: 'Личное' }] } });
      expect((await read(studioUrl + '/' + other)).status).toBe(404);
      expect((await send(studioUrl + '/' + other, 'PATCH', input, session)).status).toBe(404);
      expect((await send(invitations, 'POST', { nickname, eventId: id }, session)).status).toBe(403);
      expect((await send(path + '/executor', 'DELETE', undefined, session)).status).toBe(403);
      expect((await send(path, 'DELETE', undefined, session)).status).toBe(403);
      expect((await send(studioUrl + '/drafts', 'POST', {}, session)).status).toBe(403);
      expect((await read('/v1/org/me')).status).toBe(403);
      expect((await read(studioUrl + '/assistant/status')).status).toBe(403);
      expect((await send(path, 'PATCH', input, session)).status).toBe(200);
      const event = await (await read(path)).json();
      expect(event).toMatchObject({ title: input.title, delegated: true });
      expect((await list(session)).items).toMatchObject([{ id, sport: input.sport, posterUrl: null }]);
      expect(event.assistantMessages).toBeUndefined();

      const hidden = await prisma.stream.create({
        data: { orgId, slug: 'private-executor', ingestKey: randomUUID(), previewKey: randomUUID(), isPublic: false },
      });
      const streams = await (await read(path + '/streams')).json();
      expect(streams.map(s => s.id)).toEqual([fullStreamId]);
      expect(streams.map(s => s.id)).not.toContain(hidden.id);
      expect(streams.map(s => s.id)).not.toContain(foreignStreamId);
      expect(JSON.stringify(streams)).not.toMatch(/ingestKey|previewKey/);
      expect((await send(path + '/streams', 'GET', undefined, outsider)).status).toBe(404);
      expect((await send(path + '/venues', 'POST', { number: 1, streamId: hidden.id }, session)).status).toBe(404);
      const venueId = await create(path + '/venues', { number: 1, streamId: fullStreamId }, session);
      const athlete = { ...red.athlete, lastName: 'Делегатов' };
      const boutId = await create(path + '/bouts', {
        venueId, red: { athlete }, blue: { athlete: { ...blue.athlete, lastName: 'Соперников' } },
      }, session);
      const { redAthleteId } = await prisma.bout.findUniqueOrThrow({ where: { id: boutId } });
      const profile = studioUrl + '/athletes/' + redAthleteId;
      expect((await send(profile, 'PATCH', athlete, session)).status).toBe(404);
      expect((await send(profile + '?eventId=' + id, 'PATCH', athlete, session)).status).toBe(200);
      const otherVenue = await create(studioUrl + '/' + other + '/venues', { number: 1 });
      const hiddenAthlete = { athlete: { ...blue.athlete, lastName: 'Черновиков' } };
      await create(studioUrl + '/' + other + '/bouts', { venueId: otherVenue, red: { athlete }, blue: hiddenAthlete });
      expect((await send(profile + '?eventId=' + id, 'PATCH', red.athlete, session)).status).toBe(409);
      const hiddenBout = { venueId, red: { athlete }, blue: hiddenAthlete };
      expect((await send(path + '/bouts', 'POST', hiddenBout, session)).status).toBe(409);
      expect((await send(path + '/bouts/import', 'POST', {
        importId: randomUUID(), bouts: [hiddenBout],
      }, session)).status).toBe(409);
      expect((await send(path + '/publish', 'POST', {}, session)).status).toBe(200);
      const publicEvent = await fetch(base + publicUrl + '/' + id);
      expect(publicEvent.status).toBe(200);
      const body = await publicEvent.text();
      for (const value of ['executor', accountId, nickname, token]) expect(body).not.toContain(value);
      expect((await read(path + '/bouts/' + boutId + '/highlights')).status).toBe(200);
      expect((await send(path + '/executor', 'DELETE')).status).toBe(204);
      expect((await read(path + '/bouts/' + boutId + '/highlights')).status).toBe(404);
      expect((await send(path + '/venues', 'POST', { number: 2 }, session)).status).toBe(404);
      expect((await read(path)).status).toBe(404);
    });
  });
});
