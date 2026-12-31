import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, type Bout } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { AuthModule } from '../auth/auth.module';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { athleteIdentityKey } from '../event/athlete-identity';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { ScoreboardController } from '../event/scoreboard.controller';
import { ScoreboardGateway } from '../event/scoreboard.gateway';
import { ScoreboardService } from '../event/scoreboard.service';
import { MailService } from '../notify/mail.service';
import { NotifyModule } from '../notify/notify.module';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { SecretaryAccessController } from './secretary-access.controller';
import { SecretaryAccessService } from './secretary-access.service';
import { SecretaryController } from './secretary.controller';
import type { SecretaryActionDto } from './secretary.dto';
import { SecretaryService } from './secretary.service';
import { StudioEventAccess } from './studio-event-access';
import { StudioScoreboardController } from './studio-scoreboard.controller';
import { StudioScoreboardService } from './studio-scoreboard.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const origin = 'http://localhost:3000';
const password = randomUUID();
const date = new Date();
const expired = new Date(date.getTime() - 3_600_000);
const paid = new Date(date.getTime() + 3_600_000);
const tournament = {
  title: 'Кубок', sport: 'Борьба', level: 'local', startsOn: date, endsOn: date, publishedAt: date,
  startedAt: date, secretaryProfile: 'greco-roman-v1',
};
type Pair = Pick<Bout, 'eventId' | 'venueId' | 'id'>;

function command(kind: SecretaryActionDto['kind'], revision: number, fields: Partial<SecretaryActionDto> = {}) {
  return { kind, revision, commandId: randomUUID(), assignmentVersion: 0, ...fields };
}

describePostgres('Закрытый пульт секретаря через HTTP и PostgreSQL', () => {
  const schema = 'secretary_board_' + randomUUID().replaceAll('-', '');
  const publishBoutUpdate = jest.fn().mockResolvedValue(undefined);
  const invitations = new Map<string, string>();
  const mail = {
    canSendToRecipient: () => true,
    sendTo: async (email: string, _subject: string, text: string) => {
      const link = new URL(text.split('\n').at(-1)!);
      invitations.set(email, new URLSearchParams(link.hash.slice(1)).get('secretaryInvitation')!);
      return true;
    },
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let hash: string;
  let owner: string;
  let orgId: string;
  let eventId: string;
  let athletes: { redAthleteId: string; blueAthleteId: string };
  let first: Pair;
  let second: Pair;

  beforeAll(async () => {
    jest.replaceProperty(process, 'env', { ...process.env, SITE_URL: origin, CORS_ORIGIN: origin });
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule, NotifyModule],
      controllers: [SecretaryController, SecretaryAccessController, StudioScoreboardController, ScoreboardController],
      providers: [
        SecretaryService, SecretaryAccessService, StudioEventAccess, StudioScoreboardService, EventLifecycleService, ScoreboardService,
        { provide: ScoreboardGateway, useValue: { publishBoutUpdate } },
      ],
    }).overrideProvider(MailService).useValue(mail)
      .overrideProvider(S3Service).useValue({})
      .useMocker(token => token === PrismaService ? prisma : undefined)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/v1';
    hash = await bcrypt.hash(password, 4);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  function request(path: string, cookie: string, method = 'GET', body?: object, source = origin) {
    return fetch(base + path, {
      method, headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  }

  async function session(path: string, body: object, cookie = '') {
    const response = await request(path, cookie, 'POST', body);
    expect(response.status).toBe(200);
    return response.headers.getSetCookie().find(value => value.startsWith('access_token='))!.split(';')[0];
  }
  const login = (name: string) => session('/auth/login', { login: name, password });
  const board = () => `/secretary/events/${eventId}`;
  const bouts = (venueId: string) => `${board()}/venues/${venueId}/bouts`;
  const management = () => `/org/events/${eventId}`;
  const actions = (pair: Pair) =>
    `/secretary/events/${pair.eventId}/venues/${pair.venueId}/bouts/${pair.id}/actions`;
  const apply = (pair: Pair, action: SecretaryActionDto, user = owner) => request(actions(pair), user, 'POST', action);
  const read = (pair: Pair) => prisma.bout.findUniqueOrThrow({ where: { id: pair.id } });
  const event = () => prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  const history = (pair: Pair, query = '', user = owner) =>
    request(actions(pair) + query, user).then(response => response.json());

  async function mat(number: number, tournamentId = eventId): Promise<Pair> {
    const venue = await prisma.venue.create({ data: { eventId: tournamentId, number } });
    return prisma.bout.create({ data: {
      eventId: tournamentId, venueId: venue.id, ...athletes, sequence: number + 11, weightClass: '75 кг',
    } });
  }

  async function delegate(displayName: string, ...pairs: Pair[]) {
    const email = `${randomUUID()}@example.com`;
    const account = await prisma.account.create({
      data: { displayName, email, passwordHash: hash, emailVerifiedAt: date, consentAt: date, consentVersion },
    });
    const cookie = await login(email);
    if (pairs.length) {
      const invite = await request(management() + '/secretary-invitations', owner, 'POST', {
        email, venueIds: pairs.map(p => p.venueId), password,
      });
      expect(invite.status).toBe(204);
      const accept = await request('/me/secretary-invitations/accept', cookie, 'POST', { token: invitations.get(email) });
      expect(accept.status).toBe(200);
    }
    return { id: account.id, email, cookie };
  }

  async function transfer(pair: Pair, accountId: string, assignmentVersion: number) {
    const response = await request(`${management()}/venues/${pair.venueId}/secretary`, owner, 'PUT', {
      accountId, assignmentVersion, password,
    });
    expect(response.status).toBe(204);
  }

  function grant(accountId: string, canAssignSecretaries = false) {
    return prisma.studioExecutor.create({
      data: { orgId, accountId, nickname: 'Исполнитель', events: { create: { eventId, canAssignSecretaries } } },
    });
  }

  beforeEach(async () => {
    publishBoutUpdate.mockClear();
    invitations.clear();
    const slug = randomUUID();
    orgId = (await prisma.organization.create({
      data: { slug, name: `Федерация ${slug}`, passwordHash: hash, secretaryUntil: paid },
    })).id;
    owner = await login(slug);
    eventId = (await prisma.event.create({ data: { orgId, ...tournament } })).id;
    const [redAthleteId, blueAthleteId] = await Promise.all(['Иванов', 'Петров'].map(async lastName => {
      const names = { lastName, firstName: 'Иван' };
      return (await prisma.athlete.create({ data: { orgId, ...names, identityKey: athleteIdentityKey(names) } })).id;
    }));
    athletes = { redAthleteId, blueAthleteId };
    [first, second] = await Promise.all([mat(1), mat(2)]);
  });

  it('ограничивает снимок, историю и запись назначением в обоих контекстах аккаунта', async () => {
    const anna = await delegate('Анна', first);
    const stranger = await delegate('Зритель');
    const slug = randomUUID();
    const other = await prisma.organization.create({
      data: { slug, name: 'Другая организация', passwordHash: hash, ownerAccountId: anna.id },
    });
    const stream = await prisma.stream.create({ data: { orgId, slug: 'mat', ingestKey: randomUUID() } });
    await prisma.venue.update({ where: { id: first.venueId }, data: { streamId: stream.id } });
    const another = await prisma.event.create({ data: { ...tournament, orgId } });
    const start = command('start', 0, { assignmentVersion: 1 });
    expect((await request(board(), '')).status).toBe(401);
    expect((await request(board(), stranger.cookie)).status).toBe(404);
    expect((await request(board(), await login(slug))).status).toBe(404);
    const snapshot = await request(board(), anna.cookie);
    expect(snapshot.headers.get('cache-control')).toContain('no-store');
    const data = await snapshot.json();
    expect(data).toMatchObject({
      organizer: false, venues: [{ id: first.venueId, canWrite: true, assignmentVersion: 1,
        bouts: [{ id: first.id, sequence: 12, weightClass: '75 кг' }] }],
    });
    for (const hidden of [second.id, second.venueId, stream.ingestKey, anna.email, anna.id, orgId]) {
      expect(JSON.stringify(data)).not.toContain(hidden);
    }
    for (const pair of [second, { ...first, id: second.id }, { ...first, eventId: another.id }]) {
      expect((await request(actions(pair), anna.cookie)).status).toBe(404);
      expect((await apply(pair, start, anna.cookie)).status).toBe(404);
    }
    expect((await request(actions(first), anna.cookie, 'POST', start, 'https://other.invalid')).status).toBe(403);
    expect(await prisma.boutScoreAction.count({ where: { bout: { eventId } } })).toBe(0);
    const otherContext = await session('/auth/context', { orgId: other.id }, anna.cookie);
    expect((await request(board(), otherContext)).status).toBe(200);
    expect((await apply(first, start, otherContext)).status).toBe(200);
    expect((await request(management() + '/secretaries', otherContext)).status).toBe(404);
    await prisma.organization.update({ where: { id: orgId }, data: { isActive: false } });
    expect((await request(board(), otherContext)).status).toBe(404);
    expect((await apply(first, start, otherContext)).status).toBe(404);
  });

  it('не показывает черновик секретарю и не запускает турнир или рассылку первым действием', async () => {
    await prisma.event.update({ where: { id: eventId }, data: { publishedAt: null, startedAt: null } });
    const anna = await delegate('Анна', first);
    const start = command('start', 0, { assignmentVersion: 1 });
    expect((await request(board(), anna.cookie)).status).toBe(404);
    expect((await request(actions(first), anna.cookie)).status).toBe(404);
    expect(await (await request('/me/secretary-events', anna.cookie)).json())
      .toMatchObject({ items: [{ title: tournament.title, isPublished: false, venues: [] }] });
    await prisma.event.update({ where: { id: eventId }, data: { publishedAt: date } });
    const premature = await apply(first, start, anna.cookie);
    expect(premature.status).toBe(409);
    expect(await premature.json()).toMatchObject({ code: 'EVENT_NOT_STARTED' });
    expect((await request(`/org/scoreboard/events/${eventId}/start`, anna.cookie, 'POST')).status).toBe(404);
    expect(await event()).toMatchObject({ startedAt: null, secretaryStartedAt: null });
    expect(await prisma.tournamentStarted.count({ where: { eventId } })).toBe(0);
    expect((await read(first)).scoreboardRevision).toBe(0);
    expect(publishBoutUpdate).not.toHaveBeenCalled();
  });

  it('исполнитель видит все ковры, соблюдает назначения и теряет доступ к пульту при отзыве', async () => {
    const executor = await delegate('Исполнитель');
    await delegate('Секретарь', first);
    const manager = await delegate('Старший');
    await grant(manager.id, true);
    const access = await grant(executor.id);
    const other = await prisma.event.create({ data: { ...tournament, orgId } });
    expect((await request('/secretary/events/' + other.id, executor.cookie)).status).toBe(404);
    const data = await (await request(board(), executor.cookie)).json();
    expect(data).toMatchObject({
      organizer: true, canAssignSecretaries: false,
      venues: [{ id: first.venueId, canWrite: false }, { id: second.venueId, canWrite: true }],
    });
    expect(await (await request(board(), manager.cookie)).json()).toMatchObject({
      organizer: true, canAssignSecretaries: true,
    });
    expect(await (await request(board(), owner)).json()).toMatchObject({
      organizer: true, canAssignSecretaries: true,
    });
    expect((await apply(first, command('start', 0, { assignmentVersion: 1 }), executor.cookie)).status).toBe(409);
    expect((await apply(second, command('start', 0), executor.cookie)).status).toBe(200);
    expect(await history(second, '', executor.cookie)).toMatchObject({ items: [{ revision: 1 }] });
    expect(await prisma.boutScoreAction.findFirst({ where: { boutId: second.id } })).toMatchObject({
      actorId: executor.id, source: 'secretary_account',
    });
    expect(await (await request(`/public/events/${eventId}/scoreboard`, '')).text()).not.toContain(executor.id);
    await prisma.studioExecutor.delete({ where: { id: access.id } });
    expect((await request(board(), executor.cookie)).status).toBe(404);
    expect((await request(actions(second), executor.cookie)).status).toBe(404);
    expect((await apply(second, command('undo', 1), executor.cookie)).status).toBe(404);
    expect((await request(board(), manager.cookie)).status).toBe(200);
  });

  it('передаёт управление обычным табло и статусом только назначенного турнира', async () => {
    const executor = await delegate('Исполнитель');
    const path = '/org/scoreboard/events';
    const url = path + '/' + eventId;
    const other = await prisma.event.create({ data: { ...tournament, orgId } });
    const access = await grant(executor.id);
    await prisma.event.update({ where: { id: eventId }, data: { startedAt: null, secretaryProfile: null } });
    const call = (path: string, method = 'GET', body?: object) => request(path, executor.cookie, method, body);
    expect(await (await call(path)).json()).toMatchObject({ items: [{ id: eventId }] });
    expect((await call(path + '/' + other.id)).status).toBe(404);
    expect((await call(path + '/' + other.id + '/finish', 'POST')).status).toBe(404);
    expect((await call(url)).status).toBe(200);
    expect((await call(url + '/start', 'POST')).status).toBe(200);
    const commandUrl = url + '/bouts/' + first.id + '/actions';
    expect((await call(commandUrl, 'POST', { kind: 'start', revision: 0 })).status).toBe(200);
    expect((await call(commandUrl, 'POST', { kind: 'finish', revision: 1 })).status).toBe(200);
    expect((await call(url + '/finish', 'POST')).status).toBe(200);
    expect(await prisma.boutScoreAction.findFirst({ where: { boutId: first.id } })).toMatchObject({
      actorId: executor.id, source: 'studio',
    });
    await prisma.studioExecutor.delete({ where: { id: access.id } });
    expect(await (await call(path)).json()).toMatchObject({ items: [] });
    expect((await call(url)).status).toBe(404);
    expect((await call(commandUrl, 'POST', { kind: 'undo', revision: 2 })).status).toBe(404);
    expect((await request(url, owner)).status).toBe(200);
  });

  it('проверяет исполнителя повторно, если доступ отозван между контроллером и записью', async () => {
    const executor = await delegate('Исполнитель');
    const studio = app.get(StudioScoreboardService);
    const access = { orgId, delegated: true, executorAccountId: executor.id };
    const assigned = await grant(executor.id);
    await prisma.event.update({ where: { id: eventId }, data: { secretaryProfile: null } });
    expect((await studio.getEvent(access, eventId)).id).toBe(eventId);
    await prisma.studioExecutor.delete({ where: { id: assigned.id } });
    await expect(studio.changeEventStatus(access, eventId, 'finish')).rejects.toMatchObject({ status: 404 });
    await expect(studio.applyAction(access, eventId, first.id, { kind: 'start', revision: 0 }))
      .rejects.toMatchObject({ status: 404 });
    expect((await event()).endedAt).toBeNull();
    expect((await read(first)).startedAt).toBeNull();
  });

  it('сохраняет 3:3 на третьем ковре один раз, возвращает историю по ID и курсору', async () => {
    const third = await mat(3);
    const fourth = await mat(4);
    const anna = await delegate('Анна', first, third);
    const boris = await delegate('Борис', second);
    const starts = await Promise.all([
      apply(first, command('start', 0, { assignmentVersion: 1 }), anna.cookie),
      apply(second, command('start', 0, { assignmentVersion: 1 }), boris.cookie),
      apply(third, command('start', 0, { assignmentVersion: 1 }), anna.cookie),
      apply(fourth, command('start', 0)),
    ]);
    expect(starts.map(response => response.status)).toEqual([200, 200, 200, 200]);
    const score = (revision: number, corner: 'red' | 'blue', points: number) =>
      command('score', revision, { assignmentVersion: 1, corner, points, reason: 'action' });
    expect((await apply(third, score(1, 'red', 3), anna.cookie)).status).toBe(400);
    for (const action of [score(1, 'red', 2), score(2, 'blue', 1), score(3, 'red', 1)]) {
      expect((await apply(third, action, anna.cookie)).status).toBe(200);
    }
    publishBoutUpdate.mockClear();
    const action = score(4, 'blue', 2);
    const responses = await Promise.all([apply(third, action, anna.cookie), apply(third, action, anna.cookie)]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ redScore: 3, blueScore: 3, leader: null, revision: 5 });
    }
    expect(publishBoutUpdate).toHaveBeenCalledTimes(1);
    expect(publishBoutUpdate).toHaveBeenCalledWith(eventId, third.id, 'bout_score');
    const reuse = await apply(third, { ...action, points: 1 }, anna.cookie);
    expect(reuse.status).toBe(409);
    expect(await reuse.json()).toMatchObject({ code: 'COMMAND_CONFLICT' });
    const stale = await apply(third, score(4, 'blue', 2), anna.cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'SCOREBOARD_CHANGED' });
    const journal = await prisma.boutScoreAction.findMany({ where: { boutId: third.id }, orderBy: { revision: 'asc' } });
    expect(journal).toHaveLength(5);
    expect(journal[4]).toMatchObject({
      actorId: anna.id, commandId: action.commandId, kind: 'score', revision: 5,
      before: { redScore: 3, blueScore: 1 }, after: { redScore: 3, blueScore: 3 },
    });
    const found = await history(third, '?commandId=' + action.commandId.toUpperCase(), anna.cookie);
    expect(found).toMatchObject({ items: [{ commandId: action.commandId, revision: 5 }], nextCursor: null });
    expect(await history(third, '?commandId=' + randomUUID(), anna.cookie)).toEqual({ items: [], nextCursor: null });
    const page = await history(third, '?limit=2', anna.cookie);
    expect(page.items).toMatchObject([{ revision: 5 }, { revision: 4 }]);
    expect(page.nextCursor).toBeTruthy();
    expect((await history(third, '?cursor=' + page.nextCursor)).items)
      .toMatchObject([{ revision: 3 }, { revision: 2 }, { revision: 1 }]);
    expect((await request(actions(third) + '?cursor=broken', owner)).status).toBe(400);
    for (const pair of [first, second, fourth]) {
      expect(await read(pair)).toMatchObject({ redScore: 0, blueScore: 0, scoreboardRevision: 1 });
    }
    const snapshot = await (await request(`/public/events/${eventId}/scoreboard`, '')).json();
    expect(snapshot.items).toContainEqual(expect.objectContaining({ id: third.id, redScore: 3, blueScore: 3, revision: 5 }));
    expect(JSON.stringify(snapshot)).not.toContain(action.commandId);
  });

  it('открывает пустой ковёр один раз, уточняет углы и сохраняет запись при правках после финиша', async () => {
    const stream = await prisma.stream.create({
      data: { orgId, slug: 'quick', ingestKey: randomUUID(), isLive: true, recordingEnabled: true },
    });
    const broadcast = await prisma.broadcast.create({ data: { streamId: stream.id, title: 'Ковёр', startedAt: date } });
    await prisma.stream.update({ where: { id: stream.id }, data: { currentBroadcastId: broadcast.id } });
    const venue = await prisma.venue.create({ data: { eventId, number: 3, streamId: stream.id } });
    const path = bouts(venue.id);
    const start = { commandId: randomUUID(), assignmentVersion: 0 };
    const replies = await Promise.all([request(path, owner, 'POST', start), request(path, owner, 'POST', start)]);
    expect(replies.map(r => r.status)).toEqual([200, 200]);
    const live = await replies[0].json();
    expect(await replies[1].json()).toEqual(live);
    expect(live).toMatchObject({
      quickStart: true, sequence: 1, status: 'live', redScore: 0, blueScore: 0, revision: 1,
      redLastName: null, blueLastName: null, redAthleteId: null, blueAthleteId: null,
    });
    expect(publishBoutUpdate).toHaveBeenCalledTimes(1);
    expect(publishBoutUpdate).toHaveBeenCalledWith(eventId, live.id, 'bout_status');
    expect((await request(path, owner, 'POST', { ...start, redLabel: 'А' })).status).toBe(409);
    const pair = { eventId, venueId: venue.id, id: live.id };
    const labels = path + '/' + live.id + '/participants';
    const points = command('score', 1, { corner: 'red', points: 2, reason: 'action' });
    expect((await apply(pair, points)).status).toBe(200);
    const edit = { commandId: randomUUID(), assignmentVersion: 0, revision: 2, redLabel: ' № 17 ', blueLabel: '' };
    expect((await request(labels, owner, 'PUT', { ...edit, revision: 1 })).status).toBe(409);
    for (let i = 0; i < 2; i++) {
      const result = await request(labels, owner, 'PUT', edit);
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({
        redLastName: '№ 17', blueLastName: null, redScore: 2, canUndo: true, revision: 3, startedAt: live.startedAt,
      });
    }
    expect((await request(labels, owner, 'PUT', { ...edit, redLabel: '№ 12' })).status).toBe(409);
    for (const { commandId } of [start, edit]) {
      expect((await history(pair, '?commandId=' + commandId)).items).toEqual([expect.objectContaining({ commandId })]);
    }
    expect(publishBoutUpdate).toHaveBeenCalledTimes(3);
    expect(publishBoutUpdate).toHaveBeenLastCalledWith(eventId, live.id, 'bout_score');
    const undone = await apply(pair, command('undo', 3));
    expect(await undone.json()).toMatchObject({ redScore: 0, redLastName: '№ 17', revision: 4 });
    expect((await apply(pair, command('finish', 4, { corner: 'blue', method: 'fall' }))).status).toBe(200);
    const before = await read(pair);
    const recording = await prisma.boutRecording.findFirstOrThrow({ where: { boutId: live.id } });
    expect(recording).toMatchObject({ broadcastId: broadcast.id, startedAt: before.startedAt, endedAt: before.endedAt });
    const another = await request(path, owner, 'POST', {
      ...start, commandId: randomUUID(), redLabel: 'Петров', blueLabel: '28', weightClass: ' 60 кг ',
    });
    expect(await another.json()).toMatchObject({
      sequence: 2, redLastName: 'Петров', blueLastName: '28', weightClass: '60 кг', status: 'live', redScore: 0,
    });
    const archived = await request(labels, owner, 'PUT', {
      ...edit, commandId: randomUUID(), revision: 5, redLabel: '', blueLabel: 'Смирнов',
    });
    expect(archived.status).toBe(200);
    expect(await read(pair)).toEqual({ ...before, scoreboardRevision: 6, redLabel: null, blueLabel: 'Смирнов' });
    expect(await prisma.boutRecording.findMany({ where: { boutId: live.id } })).toEqual([recording]);
    expect(await prisma.athlete.count({ where: { orgId } })).toBe(2);
    expect(await prisma.bout.count({ where: { venueId: venue.id } })).toBe(2);
    expect(await (await request(path, owner, 'POST', start)).json()).toMatchObject({
      id: live.id, status: 'finished', revision: 6, winner: 'blue', blueLastName: 'Смирнов',
    });
  });

  it('при одновременном быстром старте оставляет одну схватку и не трогает расписание', async () => {
    const path = bouts(first.venueId);
    const attempts = await Promise.all(['№ 11', '№ 12'].map(redLabel =>
      request(path, owner, 'POST', { commandId: randomUUID(), assignmentVersion: 0, redLabel })));
    expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await attempts.find(r => r.ok)!.json()).toMatchObject({ sequence: 13, blueLastName: null });
    expect(await attempts.find(r => !r.ok)!.json()).toMatchObject({ code: 'VENUE_BOUT_LIVE' });
    expect((await apply(first, command('start', 0))).status).toBe(409);
    expect(await read(first)).toMatchObject({ ...athletes, quickStart: false, startedAt: null, sequence: 12 });
    expect(await prisma.bout.count({ where: { venueId: first.venueId } })).toBe(2);
    expect(await prisma.bout.count({ where: { venueId: second.venueId } })).toBe(1);
  });

  it('ограничивает старт и подписи назначенным ковром, после турнира оставляет правку организатору', async () => {
    const anna = await delegate('Анна', first);
    const path = bouts(first.venueId);
    const start = { commandId: randomUUID(), assignmentVersion: 1, blueLabel: '№ 4' };
    const edit = { commandId: randomUUID(), assignmentVersion: 1, revision: 1, redLabel: '№ 2', blueLabel: '№ 4' };
    expect((await request(path, anna.cookie, 'POST', start, 'https://other.invalid')).status).toBe(403);
    expect((await request(bouts(second.venueId), anna.cookie, 'POST', start)).status).toBe(404);
    expect((await request(path, owner, 'POST', start)).status).toBe(409);
    expect((await request(path, anna.cookie, 'POST', { ...start, assignmentVersion: 0 })).status).toBe(409);
    for (const redLabel of [null, 17, 'А\nБ', 'Я'.repeat(101)]) {
      expect((await request(path, anna.cookie, 'POST', { ...start, redLabel })).status).toBe(400);
    }
    expect((await request(path + '/' + first.id + '/participants', anna.cookie, 'PUT', { ...edit, revision: 0 })).status)
      .toBe(400);
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: expired } });
    expect((await request(path, anna.cookie, 'POST', start)).status).toBe(404);
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: paid } });
    expect(await prisma.bout.count({ where: { eventId, quickStart: true } })).toBe(0);
    const active = await request(path, anna.cookie, 'POST', start);
    expect(active.status).toBe(200);
    const { id } = await active.json();
    const labels = path + '/' + id + '/participants';
    expect((await request(labels, anna.cookie, 'PUT', edit, 'https://other.invalid')).status).toBe(403);
    expect((await request(labels, anna.cookie, 'PUT', { ...edit, blueLabel: undefined })).status).toBe(400);
    expect((await request(labels, owner, 'PUT', edit)).status).toBe(409);
    expect((await request(labels, anna.cookie, 'PUT', edit)).status).toBe(200);
    const finish = command('finish', 2, { assignmentVersion: 1, corner: 'red', method: 'fall' });
    expect((await apply({ ...first, id }, finish, anna.cookie)).status).toBe(200);
    expect((await request('/org/scoreboard/events/' + eventId + '/finish', owner, 'POST')).status).toBe(200);
    const archive = { ...edit, commandId: randomUUID(), revision: 3, redLabel: 'Ильин' };
    expect((await request(labels, anna.cookie, 'PUT', archive)).status).toBe(404);
    expect((await request(labels, owner, 'PUT', archive)).status).toBe(200);
    expect((await request(path, owner, 'POST', { ...start, commandId: randomUUID() })).status).toBe(409);
  });

  it('исключает параллельный старт двух пар и две записи на одной версии', async () => {
    const next = await prisma.bout.create({ data: { eventId, venueId: first.venueId, ...athletes } });
    const attempts = await Promise.all([apply(first, command('start', 0)), apply(next, command('start', 0))]);
    expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
    await expect(attempts.find(r => r.status === 409)!.json()).resolves.toMatchObject({ code: 'VENUE_BOUT_LIVE' });
    const active = attempts[0].ok ? first : next;
    const writes = await Promise.all([1, 2].map(points =>
      apply(active, command('score', 1, { corner: 'red', points, reason: 'action' }))));
    expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
    await expect(writes.find(r => r.status === 409)!.json()).resolves.toMatchObject({ code: 'SCOREBOARD_CHANGED' });
    expect((await read(active)).scoreboardRevision).toBe(2);
    expect(await prisma.boutScoreAction.count({ where: { bout: { venueId: first.venueId } } })).toBe(2);
  });

  it('обновляет версию при равном счёте и фиксирует третье предупреждение одной записью', async () => {
    const reason = 'Преимущество по последнему приёму';
    const opening = [
      command('start', 0),
      command('score', 1, { corner: 'red', points: 2, reason: 'action' }),
      command('score', 2, { corner: 'blue', points: 2, reason: 'action' }),
      command('leader', 3, { corner: 'blue', reason }),
    ];
    for (const action of opening) expect((await apply(first, action)).status).toBe(200);
    const snapshot = await (await request(`/public/events/${eventId}/scoreboard`, '')).json();
    expect(snapshot.items).toContainEqual(expect.objectContaining({
      id: first.id, redScore: 2, blueScore: 2, leader: 'blue', revision: 4,
    }));
    expect(JSON.stringify(snapshot)).not.toContain(reason);
    const warn = (revision: number) => command('warning', revision, { corner: 'blue' });
    for (const revision of [4, 5]) {
      const response = await apply(first, warn(revision));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ redScore: 2, blueScore: 2, blueWarnings: revision - 3, revision: revision + 1 });
    }
    publishBoutUpdate.mockClear();
    const last = { ...warn(6), points: 1 };
    expect((await apply(first, last)).status).toBe(400);
    expect(await read(first)).toMatchObject({ redScore: 2, blueWarnings: 2, scoreboardRevision: 6, endedAt: null });
    expect(publishBoutUpdate).not.toHaveBeenCalled();
    const finish = await apply(first, { ...last, confirmThird: true });
    expect(finish.status).toBe(200);
    expect(await finish.json()).toMatchObject({
      redScore: 3, blueScore: 2, blueWarnings: 3, revision: 7, status: 'finished',
      winner: 'red', victoryMethod: 'warnings', canUndo: false,
    });
    expect(publishBoutUpdate).toHaveBeenCalledTimes(1);
    expect(publishBoutUpdate).toHaveBeenCalledWith(eventId, first.id, 'bout_status');
    expect((await history(first)).items).toHaveLength(7);
  });

  it('после истечения подписки сохраняет пару при передаче и сверяет назначение даже после возврата', async () => {
    const anna = await delegate('Анна', first);
    const boris = await delegate('Борис', second);
    const start = command('start', 0, { assignmentVersion: 1 });
    expect((await apply(first, start, anna.cookie)).status).toBe(200);
    expect((await event()).secretaryStartedAt).toBeInstanceOf(Date);
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: expired } });
    const award = command('warning', 1, { assignmentVersion: 1, corner: 'red', points: 2 });
    expect((await apply(first, award, anna.cookie)).status).toBe(200);
    await transfer(first, boris.id, 1);
    expect((await request(board(), anna.cookie)).status).toBe(404);
    expect((await request(actions(first), anna.cookie)).status).toBe(404);
    expect((await apply(first, award, anna.cookie)).status).toBe(404);
    expect((await history(first, '', boris.cookie)).items[0]).toMatchObject({ revision: 2, blueScore: 2 });
    expect(await read(first)).toMatchObject({ redWarnings: 1, blueScore: 2, scoreboardRevision: 2 });
    await transfer(first, anna.id, 2);
    const undo = command('undo', 2, { assignmentVersion: 1 });
    const delayed = await apply(first, undo, anna.cookie);
    expect(delayed.status).toBe(409);
    expect(await delayed.json()).toMatchObject({ code: 'ASSIGNMENT_CHANGED' });
    const organizerAction = await apply(first, command('undo', 2, { assignmentVersion: 3 }));
    expect(organizerAction.status).toBe(409);
    expect(await organizerAction.json()).toMatchObject({ code: 'ASSIGNMENT_CHANGED' });
    expect((await apply(first, { ...undo, commandId: randomUUID(), assignmentVersion: 3 }, anna.cookie)).status).toBe(200);
    expect(await read(first)).toMatchObject({ redWarnings: 0, blueScore: 0, scoreboardRevision: 3 });
    const action = await prisma.boutScoreAction.findFirstOrThrow({ where: { boutId: first.id, commandId: award.commandId } });
    expect(await prisma.boutScoreAction.findFirst({ where: { boutId: first.id, revision: 3 } }))
      .toMatchObject({ undoesActionId: action.id });
    expect((await request(management() + '/secretaries/' + anna.id, owner, 'DELETE')).status).toBe(204);
    expect((await request(board(), anna.cookie)).status).toBe(404);
    expect((await apply(first, command('score', 3, {
      assignmentVersion: 3, corner: 'red', points: 1, reason: 'action',
    }), anna.cookie)).status).toBe(404);
    const other = await prisma.event.create({ data: { ...tournament, orgId } });
    const pair = await mat(1, other.id);
    expect((await apply(pair, command('start', 0))).status).toBe(409);
    expect((await read(pair)).scoreboardRevision).toBe(0);
  });

  it('фиксирует неявку без старта и оставляет исправление только организатору с причиной', async () => {
    const anna = await delegate('Анна', first);
    const finish = command('finish', 0, { assignmentVersion: 1, method: 'walkover', corner: 'blue' });
    expect((await apply(first, finish, anna.cookie)).status).toBe(200);
    const before = await read(first);
    expect(before).toMatchObject({ victoryMethod: 'walkover', startedAt: null, winner: 'blue', scoreboardRevision: 1 });
    expect((await event()).secretaryStartedAt).toBeInstanceOf(Date);
    const correction = command('correct', 1, {
      assignmentVersion: 1, method: 'walkover', corner: 'red', redScore: 0, blueScore: 0, reason: 'Опечатка в протоколе',
    });
    expect((await apply(first, correction, anna.cookie)).status).toBe(403);
    expect((await apply(first, { ...correction, reason: ' ' })).status).toBe(400);
    expect((await apply(first, correction)).status).toBe(200);
    expect(await read(first)).toMatchObject({ winner: 'red', startedAt: null, endedAt: before.endedAt, scoreboardRevision: 2 });
    expect(await prisma.boutRecording.count({ where: { boutId: first.id } })).toBe(0);
    const audit = await prisma.boutScoreAction.findFirstOrThrow({ where: { boutId: first.id, revision: 2 } });
    expect(audit).toMatchObject({
      kind: 'correct', actorId: orgId, before: { winner: 'blue' }, after: { winner: 'red' },
      label: expect.stringContaining(correction.reason),
    });
    const snapshot = await request(`/public/events/${eventId}/scoreboard`, '');
    expect(await snapshot.text()).not.toContain(correction.reason);
  });
});
