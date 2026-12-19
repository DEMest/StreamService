import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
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
import { BridgeController, StudioBridgeController } from './bridge.controller';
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
      controllers: [StudioBridgeController, BridgeController, StudioScoreboardController, SecretaryController],
      providers: [StudioEventAccess, StudioExecutorService, StudioScoreboardService, SecretaryService, EventLifecycleService, BridgeService],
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

  afterEach(() => socket?.disconnect());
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

  it('повторное назначение исполнителя не активирует отозванный ключ', async () => {
    const account = await db.account.create({ data: {
      email: randomUUID() + '@example.org', displayName: 'Оператор', passwordHash: 'fixture',
    } });
    const assign = () => db.event.update({ where: { id: eventId }, data: { executorAccountId: account.id } });
    await assign();
    const { code } = await app.get(BridgeService).code({ orgId, delegated: true, executorAccountId: account.id }, eventId);
    const { token } = await (await post('/bridge/pair', { code })).json();
    expect((await post('/bridge/session', {}, token)).status).toBe(200);
    await app.get(StudioExecutorService).revoke(orgId, eventId);
    await assign();
    expect((await post('/bridge/session', {}, token)).status).toBe(401);
    expect((await post(studio() + '/code')).status).toBe(200);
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

  it('обновляет сокет, принимает исправление, не пишет тики и сохраняет запись при смене пары', async () => {
    await connect();
    const stream = await db.stream.create({ data: { slug: 'mat', orgId, isLive: true, recordingEnabled: true, ingestKey: randomUUID() } });
    const broadcast = await db.broadcast.create({ data: { streamId: stream.id, title: 'Ковёр', startedAt: new Date() } });
    await db.stream.update({ where: { id: stream.id }, data: { currentBroadcastId: broadcast.id } });
    await db.venue.update({ where: { id: venueId }, data: { streamId: stream.id } });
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
    await sync({ fights: [next], states: [{ ...state(0), fightId: next.id }] });
    const previous = await read();
    expect(previous.endedAt).toBeInstanceOf(Date);
    expect(await db.boutRecording.findFirst({ where: { boutId: previous.id } })).toMatchObject({
      broadcastId: broadcast.id, startedAt: previous.startedAt, endedAt: previous.endedAt,
    });
    const result = { redScore: 3, blueScore: 1, winner: 'red', victoryMethod: 'points' };
    await sync({ fights: [{ ...fight, result }], states: [state(0)] });
    expect(await read()).toMatchObject(result);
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
