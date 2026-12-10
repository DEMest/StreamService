import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import { configureApi } from '../common/api/configure-api';
import { ScoreboardModule } from '../event/scoreboard.module';
import { PrismaService } from '../prisma/prisma.service';
import { StudioScoreboardController } from './studio-scoreboard.controller';
import { StudioScoreboardService } from './studio-scoreboard.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('ручной ввод счёта через HTTP и доставка через Socket.IO', () => {
  const schema = `studio_scoreboard_${randomUUID().replaceAll('-', '')}`;
  const date = new Date('2026-12-10T00:00:00Z');
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let organizer: string;
  let outsider: string;
  let orgId: string;
  let eventId: string;
  let venueId: string;
  let boutId: string;
  let socket: Socket | undefined;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'studio-scoreboard-test' }), ScoreboardModule],
      providers: [StudioScoreboardService],
      controllers: [StudioScoreboardController],
    }).useMocker((token) => token === PrismaService ? prisma : undefined).compile();
    const jwt = moduleRef.get(JwtService);
    orgId = (await prisma.organization.create({ data: { slug: 'owner', name: 'Owner', passwordHash: 'fixture' } })).id;
    organizer = jwt.sign({ sub: orgId, orgId, role: 'org_admin' });
    const otherOrg = await prisma.organization.create({ data: { slug: 'other', name: 'Other', passwordHash: 'fixture' } });
    outsider = jwt.sign({ sub: otherOrg.id, orgId: otherOrg.id, role: 'org_admin' });
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(async () => {
    const event = await prisma.event.create({
      data: { title: 'Турнир', sport: 'Борьба', level: 'local', orgId, publishedAt: date, startsOn: date, endsOn: date },
    });
    eventId = event.id;
    venueId = (await prisma.venue.create({ data: { eventId, number: 1 } })).id;
    boutId = (await prisma.bout.create({ data: { eventId, venueId } })).id;
  });

  afterEach(() => socket?.disconnect());
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      try {
        // Имя создано из UUID suite и не зависит от входных данных.
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  const orgUrl = () => `${baseUrl}/v1/org/scoreboard/events/${eventId}`;
  const snapshot = () => fetch(`${baseUrl}/v1/public/events/${eventId}/scoreboard`).then((res) => res.json());

  function apply(kind: string, revision: number, {
    id = boutId, token = organizer, ...score
  }: { id?: string; token?: string; redScore?: number | null; blueScore?: number } = {}) {
    return fetch(`${orgUrl()}/bouts/${id}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `access_token=${token}` },
      body: JSON.stringify({ kind, revision, ...score }),
    });
  }

  function receive(client: Socket, event: string) {
    return new Promise<unknown>((resolve, reject) => {
      const onEvent = (message: unknown) => {
        clearTimeout(timeout);
        resolve(message);
      };
      const timeout = setTimeout(() => {
        client.off(event, onEvent);
        reject(new Error(`Не получено событие ${event} за 2 с`));
      }, 2000);
      client.once(event, onEvent);
    });
  }

  it('проверяет сессию, принадлежность турнира и формат счёта', async () => {
    expect((await fetch(orgUrl())).status).toBe(401);
    expect((await fetch(orgUrl(), { headers: { Cookie: `access_token=${outsider}` } })).status).toBe(404);
    expect((await apply('start', 0, { token: outsider })).status).toBe(404);
    expect((await apply('finish', 0, { redScore: null, blueScore: 0 })).status).toBe(400);
    expect((await apply('finish', 0, { redScore: 3 })).status).toBe(400);
    expect(await prisma.boutScoreAction.count({ where: { boutId } })).toBe(0);
  });

  it('при одновременном старте на одном ковре записывает только одну схватку', async () => {
    const other = await prisma.bout.create({ data: { eventId, venueId } });
    const responses = await Promise.all([apply('start', 0), apply('start', 0, { id: other.id })]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    await expect(responses.find(({ status }) => status === 409)?.json()).resolves
      .toMatchObject({ code: 'VENUE_BOUT_LIVE' });
    expect(await prisma.boutScoreAction.count({ where: { bout: { venueId } } })).toBe(1);
    const { items } = await snapshot();
    expect(items.map(({ status }: { status: string }) => status).sort()).toEqual(['live', 'waiting']);

    const nextVenue = await prisma.venue.create({ data: { eventId, number: 2 } });
    const nextBout = await prisma.bout.create({ data: { eventId, venueId: nextVenue.id } });
    expect((await apply('start', 0, { id: nextBout.id })).status).toBe(200);
  });

  it('при одновременном старте и отмене завершения оставляет одну схватку в эфире', async () => {
    const next = await prisma.bout.create({ data: { eventId, venueId } });
    expect((await apply('start', 0)).status).toBe(200);
    expect((await apply('finish', 1)).status).toBe(200);
    const responses = await Promise.all([apply('undo', 2), apply('start', 0, { id: next.id })]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { items } = await snapshot();
    expect(items.filter(({ status }: { status: string }) => status === 'live')).toHaveLength(1);
    expect(await prisma.boutScoreAction.count({ where: { bout: { venueId } } })).toBe(3);
  });

  it('даёт завершить старые одновременные схватки и запрещает старт, пока ковёр занят', async () => {
    const [first, second] = await Promise.all([1, 2].map(() => prisma.bout.create({
      data: { eventId, venueId, startedAt: date },
    })));
    expect((await apply('start', 0)).status).toBe(409);
    expect((await apply('score', 0, { id: first.id, redScore: 2, blueScore: 0 })).status).toBe(200);
    expect((await apply('finish', 1, { id: first.id })).status).toBe(200);
    expect((await apply('undo', 2, { id: first.id })).status).toBe(409);
    expect((await apply('start', 0)).status).toBe(409);
    expect((await apply('finish', 0, { id: second.id })).status).toBe(200);
    const restored = await apply('undo', 2, { id: first.id });
    expect(restored.status).toBe(200);
    await expect(restored.json()).resolves.toMatchObject({ status: 'live', revision: 3, redScore: 2 });
    expect((await apply('finish', 3, { id: first.id })).status).toBe(200);
    expect((await apply('start', 0)).status).toBe(200);
  });

  it('записывает начало, счёт и итог и доставляет их зрителю за две секунды', async () => {
    socket = io(`${baseUrl}/scoreboard`, { transports: ['websocket'] });
    await receive(socket, 'connect');
    await expect(socket.timeout(2000).emitWithAck('join', { eventId })).resolves.toEqual({ ok: true });

    const [live, started] = await Promise.all([receive(socket, 'bout_status'), apply('start', 0)]);
    expect(started.status).toBe(200);
    expect(live).toMatchObject({ id: boutId, status: 'live', revision: 1 });

    const [scored, ...simultaneous] = await Promise.all([
      receive(socket, 'bout_score'),
      apply('score', 1, { redScore: 2, blueScore: 0 }), apply('score', 1, { redScore: 2, blueScore: 0 }),
    ]);
    expect(simultaneous.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(scored).toMatchObject({ id: boutId, redScore: 2, revision: 2 });

    const [final, finished] = await Promise.all([receive(socket, 'bout_status'), apply('finish', 2)]);
    expect(finished.status).toBe(200);
    expect(final).toMatchObject({ id: boutId, status: 'finished', redScore: 2, revision: 3 });
    expect(await snapshot()).toMatchObject({ items: [{ id: boutId, status: 'finished', revision: 3 }] });
    const journal = await prisma.boutScoreAction.findMany({ where: { boutId }, orderBy: { revision: 'asc' } });
    expect(journal.map(({ kind, source }) => ({ kind, source }))).toEqual([
      { kind: 'start', source: 'studio' }, { kind: 'score', source: 'studio' }, { kind: 'finish', source: 'studio' },
    ]);
  });

  it('принимает только итог, отменяет его новой записью и восстанавливает исходное состояние', async () => {
    const finished = await apply('finish', 0, { redScore: 3, blueScore: 1 });
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ status: 'finished', startedAt: null, redScore: 3, canUndo: true });
    const undone = await apply('undo', 1);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({ status: 'waiting', endedAt: null, redScore: 0, blueScore: 0, canUndo: false });
    expect((await apply('undo', 2)).status).toBe(400);
    const journal = await prisma.boutScoreAction.findMany({ where: { boutId }, orderBy: { revision: 'asc' } });
    expect(journal).toMatchObject([
      { kind: 'finish', source: 'studio', after: { redScore: 3, blueScore: 1 } },
      { kind: 'undo', source: 'studio', undoesActionId: journal[0].id, after: { redScore: 0, blueScore: 0 } },
    ]);
    await prisma.event.delete({ where: { id: eventId } });
    expect(await prisma.boutScoreAction.count({ where: { boutId } })).toBe(0);
  });
});
