import { SessionAccessService } from '../auth/session-access.service';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as sharp from 'sharp';
import { io, Socket } from 'socket.io-client';
import { configureApi } from '../common/api/configure-api';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { ScoreboardModule } from '../event/scoreboard.module';
import { SecretaryController } from '../org/secretary.controller';
import { SecretaryService } from '../org/secretary.service';
import { StudioEventAccess } from '../org/studio-event-access';
import { StudioExecutorService } from '../org/studio-executor.service';
import { StudioScoreboardController } from '../org/studio-scoreboard.controller';
import { StudioScoreboardService } from '../org/studio-scoreboard.service';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { BridgeController, PublicOverlayController, StudioBridgeController } from './bridge.controller';
import { BridgeService } from './bridge.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgres = databaseUrl ? describe : describe.skip;
postgres('Bridge, Студия и публичное табло', () => {
  const schema = 'bridge_' + randomUUID().replaceAll('-', '');
  let db: PrismaClient;
  let app: INestApplication;
  let url: string;
  let jwt: JwtService;
  let orgId: string;
  let owner: string;
  let eventId: string;
  let venueId: string;
  let device: string;
  let sessionId: string;
  let sequence: number;
  let socket: Socket;
  const images = new Map<string, Buffer>();
  const s3 = {
    putObject: async (key: string, value: Buffer) => images.set(key, value),
    getObjectBuffer: async (key: string) => images.get(key),
    deleteObject: async (key: string) => images.delete(key),
  };
  const events = [{ id: 'cup', name: 'Кубок' }];
  const mats = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const fight = {
    id: 'fight', matId: 'a', sequence: 1, number: 44, weightClass: '67 кг',
    red: { lastName: 'Первый', firstName: 'Артём', countryCode: 'RUS' },
    blue: { lastName: 'Второй', firstName: 'Лев' },
  };
  const state = (score = 2, version = 2) => ({
    fightId: fight.id, matId: 'a', assignmentVersion: version, redScore: score, blueScore: 0,
    redWarnings: 1, blueWarnings: 0, capturedAt: Date.now(), period: 1,
    clock: { remainingMs: 120000, running: true, mode: 'countdown' },
  });

  async function boot() {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'bridge-test' }), ScoreboardModule],
      controllers: [StudioBridgeController, PublicOverlayController, BridgeController, StudioScoreboardController, SecretaryController],
      providers: [SessionAccessService, AccountSessionsService, StudioEventAccess, StudioExecutorService, StudioScoreboardService, SecretaryService, EventLifecycleService,
        BridgeService, ImageService, { provide: S3Service, useValue: s3 }],
    }).useMocker(token => token === PrismaService ? db : {}).compile();
    jwt = moduleRef.get(JwtService);
    app = moduleRef.createNestApplication();
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl() + '/v1';
  }

  beforeAll(async () => {
    const connection = new URL(databaseUrl);
    connection.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: connection.href },
    });
    db = new PrismaClient({ datasourceUrl: connection.href });
    await boot();
    orgId = (await db.organization.create({ data: {
      slug: 'bridge', name: 'Клуб', passwordHash: 'fixture', secretaryUntil: new Date(Date.now() + 86400000),
    } })).id;
    await db.organization.create({ data: { id: 'other', slug: 'other', name: 'Чужой клуб', passwordHash: 'fixture' } });
    owner = jwt.sign({ sub: orgId, orgId, role: 'org_admin' });
  });

  beforeEach(async () => {
    const event = await db.event.create({
      data: { title: 'Кубок', sport: 'Борьба', level: 'local', orgId, publishedAt: new Date(),
        venues: { create: [{ number: 1 }, { number: 2 }] } },
      include: { venues: { orderBy: { number: 'asc' } } },
    });
    eventId = event.id;
    venueId = event.venues[0].id;
  });

  afterEach(() => {
    socket?.disconnect();
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await app?.close();
    if (db) {
      await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await db.$disconnect();
    }
  });

  const studio = () => '/org/events/' + eventId + '/bridge';
  const get = async (path: string) => (await fetch(url + path, { headers: { Authorization: 'Bearer ' + owner } })).json();
  const current = () => get('/public/events/' + eventId + '/scoreboard/current');
  const post = (path: string, data = {}, token = owner) => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(data),
  });
  const sync = (data = {}) => post('/bridge/sync', {
    sessionId, sequence: ++sequence, arenaOnline: true, arenaEventId: 'cup', ...data,
  }, device);
  const configure = (source: string, assignmentVersion: number, id = venueId, matId = 'a') => post(studio() + '/venue', {
    source, assignmentVersion, venueId: id, matId, delayMs: 6500, overlay: true,
  });
  const read = () => db.bout.findFirstOrThrow({ where: { eventId, externalId: 'uww:cup:fight' } });
  async function connect(live = true) {
    const { code } = await (await post(studio() + '/code')).json();
    const pairs = await Promise.all([post('/bridge/pair', { code }), post('/bridge/pair', { code })]);
    expect(pairs.map(r => r.status).sort()).toEqual([200, 401]);
    device = (await pairs.find(r => r.ok).json()).token;
    sessionId = (await (await post('/bridge/session', {}, device)).json()).sessionId;
    sequence = 0;
    expect((await sync({ events })).status).toBe(200);
    expect((await post(studio() + '/select', { arenaEventId: 'cup' })).status).toBe(200);
    await sync({ mats });
    expect((await configure('manual', 0)).status).toBe(200);
    expect((await post(studio() + '/import')).status).toBe(200);
    expect((await sync({ fights: [fight], states: [state(1, 1)] })).status).toBe(200);
    if (live) expect((await configure('uww', 1)).status).toBe(200);
  }

  const subscription = (secretaryUntil: Date | null) =>
    db.organization.update({ where: { id: orgId }, data: { secretaryUntil } });

  it('блокирует UWW без подписки, включая неиспользованный код и импорт', async () => {
    const { code } = await (await post(studio() + '/code')).json();
    try {
      await subscription(null);
      expect(await get(studio())).toMatchObject({
        subscriptionRequired: true, canRevoke: true, paired: false, venues: [], events: [], mats: [],
      });
      expect((await post('/bridge/pair', { code })).status).toBe(401);
      for (const [command, body] of [
        ['code', {}], ['import', {}], ['select', { arenaEventId: 'cup' }],
      ] as const) {
        expect((await post(studio() + '/' + command, body)).status).toBe(403);
      }
      expect((await configure('uww', 0)).status).toBe(403);
      expect((await post(studio() + '/revoke')).status).toBe(200);
      expect((await get(studio())).canRevoke).toBe(false);
      expect((await post(studio() + '/code', {}, jwt.sign({ sub: 'other', orgId: 'other', role: 'org_admin' }))).status).toBe(404);
    } finally { await subscription(new Date(Date.now() + 86400000)); }
  });

  it('с общей оплатой табло принимает UWW без профиля, а после истечения закрывает действующую сессию', async () => {
    const shopId = '12345';
    jest.replaceProperty(process, 'env', {
      ...process.env, NODE_ENV: 'test', SITE_URL: 'http://localhost:3000',
      YOOKASSA_TEST_ORG_ID: orgId, YOOKASSA_TEST_SHOP_ID: shopId, YOOKASSA_TEST_SECRET_KEY: 'test_' + randomUUID(),
    });
    try {
      await subscription(null);
      const { id } = await db.studioTestPayment.create({ data: {
        orgId, shopId, product: 'secretary', planId: 'secretary-month', paymentId: randomUUID(),
        status: 'succeeded', validUntil: new Date(Date.now() + 86400000),
      } });
      await connect();
      expect((await sync({ states: [state(4)] })).status).toBe(200);
      for (const status of ['pending', 'canceled']) {
        await db.studioTestPayment.update({ where: { id, orgId }, data: { status, accessId: randomUUID() } });
        expect((await get(studio())).paired).toBe(true);
        expect((await sync({ states: [state(4)] })).status).toBe(200);
      }
      await db.studioTestPayment.update({ where: { id, orgId }, data: { validUntil: new Date(0) } });
      expect((await sync({ states: [state(8)] })).status).toBe(401);
      expect((await post('/bridge/session', {}, device)).status).toBe(401);
      expect((await read()).redScore).toBe(4);
      expect(await get(studio())).toMatchObject({
        subscriptionRequired: true, canRevoke: true, venues: [], mats: [], events: [], arenaEventId: null,
      });
      expect((await post(studio() + '/revoke')).status).toBe(200);
      expect(await db.venue.findUnique({ where: { id: venueId, eventId } })).toMatchObject({ scoreSource: 'manual' });
      expect((await current()).timingVenueIds).toEqual([]);
    } finally { await subscription(new Date(Date.now() + 86400000)); }
  });

  it('изолирует организацию, просмотр, сессию и версию ковра. Отзывает ключ', async () => {
    const foreign = jwt.sign({ sub: 'other', orgId: 'other', role: 'org_admin' });
    expect((await post(studio() + '/code', {}, foreign)).status).toBe(404);
    await connect(false);
    expect((await get(studio())).venues[0].preview.redScore).toBe(1);
    expect((await current()).timing).toEqual([]);
    expect((await read()).startedAt).toBeNull();
    expect((await configure('uww', 0)).status).toBe(409);
    expect((await configure('uww', 1)).status).toBe(200);
    const stale = await (await sync({ states: [state(6, 1)] })).json();
    expect(stale.errors.a).toBeTruthy();
    expect((await sync({ sequence, states: [state()] })).status).toBe(400);
    expect((await sync({ states: [{ ...state(), redScore: -1 }] })).status).toBe(400);
    expect((await sync({ states: [state(), state(3)] })).status).toBe(400);
    expect((await sync({ states: [null] })).status).toBe(400);
    await sync({ arenaEventId: 'other', states: [state()] });
    expect((await read()).startedAt).toBeNull();
    await sync({ states: [state(4)] });
    await sync({ states: [{ ...state(), capturedAt: Date.now() - 30000 }] });
    expect((await read()).redScore).toBe(4);
    await post(studio() + '/revoke');
    expect((await sync()).status).toBe(401);
    expect((await current()).timingVenueIds).toEqual([]);
    expect((await read()).redScore).toBe(4);
  });

  it('сохраняет оформление одного ковра, ограничивает файлы и не дублирует судейские снимки', async () => {
    await connect();
    await sync({ states: [state()] });
    const style = { position: 'bottom-right', scale: 105, redColor: '#aa0033', blueColor: '#123456',
      panelColor: '#212121', caption: 'Лига' };
    const config = { venueId, assignmentVersion: 2, source: 'uww', matId: 'a', overlay: true, delayMs: 4400, overlayStyle: style };
    for (const bad of [{ scale: 500 }, { position: 'center' }, { panelColor: 'url(https://example.org)' },
      { templateUrl: 'http://example.org' }, { templateUrl: 'https://127.0.0.1/x' }, { templateUrl: 'javascript:alert(1)' }]) {
      expect((await post(studio() + '/venue', { ...config, overlayStyle: { ...style, ...bad } })).status).toBe(400);
    }
    const png = await sharp({ create: { width: 20, height: 20, channels: 4, background: '#ff00ff80' } }).png().toBuffer();
    const send = async (logo: Buffer, background: Buffer, token = owner) => {
      const body = new FormData();
      body.set('settings', JSON.stringify(config));
      body.set('logo', new Blob([new Uint8Array(logo)], { type: 'image/png' }), '../logo.png');
      body.set('background', new Blob([new Uint8Array(background)], { type: 'image/png' }), 'bg.png');
      return fetch(url + studio() + '/venue/graphics', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body });
    };
    const foreign = jwt.sign({ sub: 'other', orgId: 'other', role: 'org_admin' });
    expect((await send(png, png, foreign)).status).toBe(404);
    expect((await send(png, Buffer.from('fake'))).status).toBe(400);
    expect((await send(Buffer.alloc(2 * 1024 * 1024 + 1), png)).status).toBe(413);
    expect(images.size).toBe(0);
    socket = io((await app.getUrl()) + '/scoreboard', { transports: ['websocket'] });
    await new Promise<void>(resolve => socket.once('connect', resolve));
    await socket.emitWithAck('join', { eventId, compact: true });
    const changed = new Promise(resolve => socket.once('overlay_update', resolve));
    expect((await send(png, png)).status).toBe(200);
    expect(await changed).toMatchObject({ eventId, venueId, overlayStyle: style, assignmentVersion: 3 });
    expect((await send(png, png)).status).toBe(409);
    expect(images.size).toBe(2);
    const settings = (await current()).overlays[0];
    expect(settings).toMatchObject({ venueId, overlayStyle: style, delayMs: 4400 });
    const [first, second] = (await get(studio())).venues;
    expect(second.overlayStyle).toBeNull();
    expect(second.logoUrl).toBeUndefined();
    expect(first.overlayStyle).toEqual(style);
    const readImage = (path: string, token?: string) => fetch(url.replace(/\/v1$/, '') + path.slice(4), {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    expect((await readImage(first.logoUrl, foreign)).status).toBe(404);
    expect((await readImage(first.logoUrl, owner)).status).toBe(200);
    const logo = await readImage(settings.logoUrl);
    expect(logo.headers.get('content-type')).toContain('image/webp');
    expect((await sharp(Buffer.from(await logo.arrayBuffer())).metadata()).hasAlpha).toBe(true);
    expect((await readImage(settings.backgroundUrl.replace(venueId, second.id))).status).toBe(404);
    await sync({ states: [state(2, 3)] });
    expect(await db.timingPoint.count({ where: { venueId } })).toBe(1);
    expect((await post(studio() + '/venue', { ...config, assignmentVersion: 3, overlayStyle: null,
      removeLogo: true, removeBackground: true })).status).toBe(200);
    expect(images.size).toBe(0);
    expect((await readImage(settings.logoUrl)).status).toBe(404);
  });

  async function assign(accountId?: string) {
    const account = accountId ? { connect: { id: accountId } } : { create: {
      email: randomUUID() + '@example.org', displayName: 'Оператор', passwordHash: 'fixture',
    } };
    return db.studioExecutor.create({ data: {
      org: { connect: { id: orgId } }, account, nickname: 'Оператор', events: { create: { eventId } },
    } });
  }

  it('повторное назначение исполнителя не активирует отозванный ключ', async () => {
    const { accountId } = await assign();
    const executor = { orgId, delegated: true, executorAccountId: accountId };
    const { code } = await app.get(BridgeService).code(executor, eventId);
    const setDesign = (assignmentVersion: number) => app.get(BridgeService).venue(executor, eventId, {
      venueId, assignmentVersion, source: 'manual', matId: null, delayMs: 8000, overlay: true,
      overlayStyle: { position: 'top-right', scale: 100, caption: 'Кубок', panelColor: '#010203',
        redColor: '#aa0033', blueColor: '#112277', templateUrl: '/overlays/score.html' },
    });
    await expect(setDesign(0)).resolves.toEqual({ ok: true });
    const { token } = await (await post('/bridge/pair', { code })).json();
    expect((await post('/bridge/session', {}, token)).status).toBe(200);
    await app.get(StudioExecutorService).revoke(orgId, eventId);
    await expect(setDesign(1)).rejects.toMatchObject({ status: 404 });
    await assign(accountId);
    expect((await post('/bridge/session', {}, token)).status).toBe(401);
    expect((await post(studio() + '/code')).status).toBe(200);
  });

  it('сохраняет Bridge при отзыве другого исполнителя и отключает его при снятии турнира у автора кода', async () => {
    const first = await assign();
    const other = await assign();
    const access = app.get(StudioExecutorService);
    const bridge = app.get(BridgeService);
    const executor = { orgId, delegated: true, executorAccountId: first.accountId };
    const { code } = await bridge.code(executor, eventId);
    const { token } = await (await post('/bridge/pair', { code })).json();
    await access.remove(orgId, other.id, other.version);
    await access.update(orgId, first.id, {
      version: first.version, nickname: first.nickname, events: [{ eventId, canAssignSecretaries: true }],
    });
    expect((await get(studio())).paired).toBe(true);
    expect((await post('/bridge/session', {}, token)).status).toBe(200);
    await access.update(orgId, first.id, {
      version: first.version + 1, nickname: first.nickname, events: [], createDraft: true,
    });
    expect((await get(studio())).paired).toBe(false);
    expect((await post('/bridge/session', {}, token)).status).toBe(401);
    await expect(bridge.status(executor, eventId)).rejects.toMatchObject({ status: 404 });
    expect((await post(studio() + '/code')).status).toBe(200);
  });

  it('отменяет неиспользованный код при полном отзыве доступа автора', async () => {
    const person = await assign();
    const { code } = await app.get(BridgeService).code({ orgId, delegated: true, executorAccountId: person.accountId }, eventId);
    await app.get(StudioExecutorService).remove(orgId, person.id, person.version);
    await assign(person.accountId);
    expect((await post('/bridge/pair', { code })).status).toBe(401);
  });

  it('блокирует спорные углы до сверки и принимает подтверждённый итог только для той же пары', async () => {
    await connect();
    await sync({ states: [state()] });
    const swapped = { ...fight, red: fight.blue, blue: fight.red };
    const conflict = await (await sync({ fights: [swapped], states: [state(5)] })).json();
    expect(conflict.errors.a).toBeTruthy();
    await sync({ states: [state(6)] });
    expect(await read()).toMatchObject({ redScore: 2, arenaRosterConflict: true });
    await sync({ fights: [fight], states: [{ ...state(4), winner: 'red' }] });
    await sync({ states: [{ ...state(0), winner: 'red', victoryMethod: 'fall' }] });
    expect(await read()).toMatchObject({ redScore: 4, victoryMethod: 'fall', arenaRosterConflict: false });
    const result = { redScore: 2, blueScore: 3, winner: 'blue', victoryMethod: 'points' };
    await sync({ fights: [{ ...fight, result }] });
    await sync({ states: [{ ...state(9), winner: 'red', victoryMethod: 'fall' }] });
    expect(await read()).toMatchObject({ ...result, arenaConfirmedAt: expect.any(Date) });
    expect((await current()).timing.at(-1)).toMatchObject({ ...result, clock: { running: false } });
  });

  it('двигает очередь и меняет ещё не начатые пары без дублей', async () => {
    await connect();
    const second = (await get(studio())).venues[1].id;
    expect((await configure('manual', 0, second, 'a')).status).toBe(409);
    await configure('manual', 0, second, 'b');
    const changed = { ...fight, matId: 'b', sequence: 12, blue: { ...fight.blue, lastName: 'Третий' } };
    await sync({ fights: [changed] });
    await sync({ fights: [changed] });
    expect(await db.bout.count({ where: { eventId } })).toBe(1);
    expect(await read()).toMatchObject({ venueId: second, sequence: 12, scoreboardRevision: 1 });
    expect((await current()).items[0].blueLastName).toBe('Третий');
    await sync({ states: [state()] });
    expect((await read()).startedAt).toBeNull();
  });

  async function startRecording() {
    const stream = await db.stream.create({ data: {
      slug: venueId, orgId, isLive: true, recordingEnabled: true, ingestKey: randomUUID(),
    } });
    const broadcast = await db.broadcast.create({ data: { streamId: stream.id, title: 'Ковёр', startedAt: new Date() } });
    await db.stream.update({ where: { id: stream.id }, data: { currentBroadcastId: broadcast.id } });
    await db.venue.update({ where: { id: venueId }, data: { streamId: stream.id } });
    return broadcast;
  }

  it('показывает готовую пару на видео, а турнир и схватку начинает по первым запущенным часам', async () => {
    await connect();
    const ready = state(0);
    ready.clock.running = false;
    await sync({ states: [ready] });
    const before = await current();
    expect(before.items[0]).toMatchObject({ status: 'waiting', startedAt: null });
    expect(before.timing.at(-1)).toMatchObject({
      boutId: before.items[0].id, redLastName: 'Первый', blueLastName: 'Второй', clock: { running: false },
    });
    const desk = () => get('/org/scoreboard/events/' + eventId);
    expect((await desk()).status).toBe('waiting');

    await startRecording();
    const start = state(0);
    await sync({ states: [start] });
    const live = await desk();
    expect(live.status).toBe('live');
    expect(live.venues[0].bouts[0].clipStatus).toBe('linked');
    await sync({ states: [{ ...state(0), clock: { ...ready.clock, remainingMs: 0 } }] });
    await sync({ states: [{ ...state(0), break: true }] });
    await sync({ states: [{ ...state(2), period: 2 }] });
    expect((await current()).items[0]).toMatchObject({
      status: 'live', startedAt: new Date(start.capturedAt).toISOString(), endedAt: null, redScore: 2,
    });
    const finish = { ...state(2), winner: 'red', clock: ready.clock };
    await sync({ states: [finish] });
    expect((await desk()).venues[0].bouts[0]).toMatchObject({
      status: 'finished', startedAt: new Date(start.capturedAt).toISOString(),
      endedAt: new Date(finish.capturedAt).toISOString(), winner: 'red', clipStatus: 'processing',
    });
  });

  it('игнорирует служебные часы и истёкший отсчёт, принимает старт прямого отсчёта с нуля', async () => {
    await connect();
    await sync({ states: [{ ...state(), clock: undefined }] });
    await sync({ states: [{ ...state(), break: true }] });
    await sync({ states: [{ ...state(), overtime: true }] });
    const zero = { ...state().clock, remainingMs: 0 };
    await sync({ states: [{ ...state(), clock: zero }] });
    expect((await current()).items[0]).toMatchObject({ status: 'waiting', redScore: 0 });
    await sync({ states: [{ ...state(0), clock: { ...zero, mode: 'countup' } }] });
    expect((await current()).items[0].status).toBe('live');
  });

  it('сохраняет победу без выхода на ковёр без фиктивного старта и клипа', async () => {
    await connect();
    const result = { ...state(0), winner: 'blue', clock: undefined };
    await sync({ states: [result] });
    const desk = await get('/org/scoreboard/events/' + eventId);
    expect(desk.venues[0].bouts[0]).toMatchObject({
      status: 'finished', startedAt: null, endedAt: new Date(result.capturedAt).toISOString(),
      winner: 'blue', clipStatus: 'no_start',
    });
  });

  it('обновляет сокет, принимает исправление, не пишет тики и сохраняет запись при смене пары', async () => {
    await connect();
    const broadcast = await startRecording();
    socket = io((await app.getUrl()) + '/scoreboard', { transports: ['websocket'] });
    await new Promise<void>(resolve => socket.once('connect', resolve));
    expect(await socket.emitWithAck('join', { eventId })).toEqual({ ok: true });
    const received = new Promise(resolve => socket.once('timing_update', resolve));
    await sync({ states: [state(4)] });
    expect(await received).toMatchObject({ eventId, redScore: 4, delayMs: 6500, redCountry: 'RU' });
    expect(await socket.emitWithAck('join', { eventId, compact: true })).toEqual({ ok: true });
    const compact = new Promise(resolve => socket.once('bridge_update', resolve));
    const duplicate = jest.fn();
    socket.on('timing_update', duplicate);
    await sync({ states: [state(4)] });
    expect(await db.timingPoint.count({ where: { venueId } })).toBe(1);
    await sync({ states: [{ ...state(), clock: { ...state().clock, remainingMs: 0, running: false } }] });
    expect(await compact).toMatchObject({ eventId, points: [{ redScore: 2 }], bouts: [{ redScore: 2 }] });
    expect(duplicate).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ redScore: 2, endedAt: null, scoreboardRevision: 2 });
    const next = { ...fight, id: 'next', sequence: 2 };
    const ready = { ...state(0), fightId: next.id, clock: { ...state().clock, running: false } };
    await sync({ fights: [next], states: [ready] });
    const previous = await read();
    expect(previous.endedAt).toEqual(new Date(ready.capturedAt));
    expect((await current()).items[1]).toMatchObject({ status: 'waiting', startedAt: null });
    expect(await db.boutRecording.findFirst({ where: { boutId: previous.id } })).toMatchObject({
      broadcastId: broadcast.id, startedAt: previous.startedAt, endedAt: previous.endedAt,
    });
    const result = { redScore: 3, blueScore: 1, winner: 'red', victoryMethod: 'points' };
    await sync({ fights: [{ ...fight, result }], states: [state(0)] });
    expect(await read()).toMatchObject({ ...result, endedAt: previous.endedAt });
    expect((await current()).timing.at(-1).redScore).toBe(0);
    expect(await db.event.findUnique({ where: { id: eventId } })).toMatchObject({ endedAt: null });
    expect(await db.boutScoreAction.count({ where: { boutId: previous.id, kind: 'score' } })).toBe(0);
  });

  it('восстанавливает историю после перезапуска API, не принимает старую сессию', async () => {
    await connect();
    await sync({ states: [state()] });
    await app.close();
    await boot();
    expect((await sync({ states: [state(0)] })).status).toBe(409);
    expect((await current()).timing[0].redScore).toBe(2);
    const old = sessionId;
    sessionId = (await (await post('/bridge/session', {}, device)).json()).sessionId;
    expect((await sync({ sessionId: old })).status).toBe(409);
    await sync({ states: [state(6)] });
    expect((await read()).redScore).toBe(6);
  });

  it('блокирует оба пульта только на автоматическом ковре, затем сохраняет счёт в ручном режиме', async () => {
    await connect();
    await sync({ states: [state()] });
    const bout = await read();
    const path = '/org/scoreboard/events/' + eventId + '/bouts/' + bout.id + '/actions';
    const action = { kind: 'score', revision: bout.scoreboardRevision, redScore: 5, blueScore: 1 };
    expect((await post(path, action)).status).toBe(409);
    await db.event.update({ where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1' } });
    const quick = (id: string, version: number) => post('/secretary/events/' + eventId + '/venues/' + id + '/bouts', {
      commandId: randomUUID(), assignmentVersion: version, redLabel: 'Один', blueLabel: 'Два',
    });
    expect((await quick(venueId, 2)).status).toBe(409);
    expect((await quick((await get(studio())).venues[1].id, 0)).status).toBe(200);
    expect((await configure('manual', 2)).status).toBe(200);
    expect((await read()).redScore).toBe(2);
    expect((await post(path, action)).status).toBe(200);
    await sync({ states: [state(0)] });
    expect((await read()).redScore).toBe(5);
  });
});
