import { SessionAccessService } from '../auth/session-access.service';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import { configureApi } from '../common/api/configure-api';
import { athleteIdentityKey } from '../event/athlete-identity';
import { EventFeedController } from '../event/event-feed.controller';
import { EventFeedService } from '../event/event-feed.service';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { ScoreboardModule } from '../event/scoreboard.module';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { SeoPingService } from '../seo/seo-ping.service';
import { StreamService } from '../stream/stream.service';
import { S3Service } from '../storage/s3.service';
import { SecretaryController } from './secretary.controller';
import { SecretaryService } from './secretary.service';
import { StudioEventAccess } from './studio-event-access';
import { StudioScoreboardController } from './studio-scoreboard.controller';
import { StudioScoreboardService } from './studio-scoreboard.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('ручной ввод счёта через HTTP и доставка через Socket.IO', () => {
  const schema = `studio_scoreboard_${randomUUID().replaceAll('-', '')}`;
  const date = new Date('2026-12-10T00:00:00Z');
  const s3 = {
    getObjectBuffer: jest.fn().mockResolvedValue(Buffer.from('кадр')),
    getObjectText: jest.fn().mockResolvedValue('#EXTM3U'),
    getPresignedUrl: jest.fn().mockResolvedValue('https://media.example/download.mp4'),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let organizer: string;
  let outsider: string;
  let orgId: string;
  let otherOrgId: string;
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
      providers: [
        SessionAccessService, AccountSessionsService, SecretaryService, StudioEventAccess, StudioScoreboardService, EventLifecycleService, EventFeedService,
        StreamService, ImageService,
      ],
      controllers: [SecretaryController, StudioScoreboardController, EventFeedController],
    }).useMocker((token) => {
      if (token === PrismaService) return prisma;
      if (token === S3Service) return s3;
      if (token === SeoPingService) return { streamStateChanged: jest.fn() };
      return {};
    }).compile();
    const jwt = moduleRef.get(JwtService);
    orgId = (await prisma.organization.create({ data: { slug: 'owner', name: 'Owner', passwordHash: 'fixture' } })).id;
    organizer = jwt.sign({ sub: orgId, orgId, role: 'org_admin' });
    const otherOrg = await prisma.organization.create({ data: { slug: 'other', name: 'Other', passwordHash: 'fixture' } });
    otherOrgId = otherOrg.id;
    outsider = jwt.sign({ sub: otherOrgId, orgId: otherOrgId, role: 'org_admin' });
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
  const publicUrl = () => `${baseUrl}/v1/public/events/${eventId}`;
  const snapshot = () => fetch(`${publicUrl()}/scoreboard`).then((res) => res.json());
  const eventRow = (id = eventId) => prisma.event.findUniqueOrThrow({ where: { id } });

  function changeEvent(action: 'start' | 'finish', token = organizer) {
    return fetch(`${orgUrl()}/${action}`, { method: 'POST', headers: { Cookie: `access_token=${token}` } });
  }

  async function attachStream(slug: string, isLive = false) {
    const stream = await prisma.stream.create({ data: { slug, orgId, ingestKey: randomUUID(), isLive } });
    await prisma.venue.update({ where: { id: venueId }, data: { streamId: stream.id } });
    return stream;
  }

  function apply(kind: string, revision: number, {
    id = boutId, token = organizer, ...score
  }: { id?: string; token?: string; durationSeconds?: number; redScore?: number | null; blueScore?: number } = {}) {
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

  async function studioBout() {
    const response = await fetch(orgUrl(), { headers: { Cookie: `access_token=${organizer}` } });
    expect(response.status).toBe(200);
    return (await response.json()).venues[0].bouts[0];
  }

  it('проверяет источник заново на старте и сохраняет причину пропуска при изменении эфира', async () => {
    expect(await studioBout()).toMatchObject({ clipStatus: 'no_stream' });
    const stream = await attachStream('preflight');
    expect(await studioBout()).toMatchObject({ clipStatus: 'offline' });
    await app.get(StreamService).handleWebhook('live/owner/preflight', 'publish');
    expect(await studioBout()).toMatchObject({ clipStatus: 'recording_off' });
    const setRecording = (recordingEnabled: boolean) => prisma.stream.update({
      where: { id: stream.id }, data: { recordingEnabled },
    });
    await setRecording(true);
    expect(await studioBout()).toMatchObject({ clipStatus: 'ready_to_start' });

    await setRecording(false);
    const started = await apply('start', 0);
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ status: 'live', clipStatus: 'recording_off' });
    await setRecording(true);
    expect(await studioBout()).toMatchObject({ clipStatus: 'recording_off' });
    expect((await snapshot()).items[0]).not.toHaveProperty('clipStatus');
    expect(await prisma.boutRecording.count({ where: { boutId } })).toBe(0);
    expect(await (await apply('undo', 1)).json()).toMatchObject({ status: 'waiting', clipStatus: 'ready_to_start' });
    expect(await (await apply('start', 2)).json()).toMatchObject({ status: 'live', clipStatus: 'linked' });
    expect(await prisma.boutRecording.count({ where: { boutId } })).toBe(1);
  });

  it('при позднем publish оставляет начатую схватку без записи', async () => {
    const stream = await attachStream('late');
    await prisma.stream.update({ where: { id: stream.id }, data: { recordingEnabled: true } });
    expect(await (await apply('start', 0)).json()).toMatchObject({ status: 'live', clipStatus: 'offline' });
    await app.get(StreamService).handleWebhook('live/owner/late', 'publish');
    expect((await apply('score', 1, { redScore: 1, blueScore: 0 })).status).toBe(200);
    expect(await (await apply('finish', 2)).json()).toMatchObject({ status: 'finished', clipStatus: 'offline' });
    expect(await studioBout()).toMatchObject({ clipStatus: 'offline' });
    expect(await prisma.boutRecording.count({ where: { boutId } })).toBe(0);
  });

  it('скрывает состояние потока другой организации, разрешая старт без записи', async () => {
    const stream = await attachStream('foreign', true);
    await prisma.stream.update({ where: { id: stream.id }, data: { orgId: otherOrgId, recordingEnabled: true } });
    expect(await studioBout()).toMatchObject({ clipStatus: 'no_stream' });
    expect(await (await apply('start', 0)).json()).toMatchObject({ status: 'live', clipStatus: 'no_stream' });
    expect(await prisma.boutRecording.count({ where: { boutId } })).toBe(0);
  });

  it('собирает записи всех ковров от новых к старым, сохраняя стадию и границы турнира', async () => {
    const stream = await attachStream('shared', true);
    const broadcast = await prisma.broadcast.create({
      data: { streamId: stream.id, title: 'Ковёр', startedAt: date },
    });
    const second = await prisma.event.create({
      data: { orgId, title: 'Другой турнир', level: 'local', sport: 'Борьба', publishedAt: date,
        venues: { create: { number: 1, streamId: stream.id } } }, include: { venues: true },
    });
    async function record(venue: { id: string; eventId: string }, sequence: number, arenaStage?: string) {
      const startedAt = new Date(date.getTime() + sequence * 600_000);
      const endedAt = new Date(startedAt.getTime() + 180_000);
      return prisma.bout.create({ data: {
        eventId: venue.eventId, venueId: venue.id, sequence, arenaStage, startedAt, endedAt,
        redScore: sequence, blueScore: 0,
        recordings: { create: { broadcastId: broadcast.id, startedAt, endedAt, manifestPath: 'clip/vod.m3u8' } },
      } });
    }
    const first = await record({ id: venueId, eventId }, 1);
    const matB = await prisma.venue.create({ data: { eventId, number: 2, name: 'Ковёр Б' } });
    const last = await record(matB, 2, '1/4 Final');
    const other = await record(second.venues[0], 3);
    const url = `${publicUrl()}/bouts?section=recordings&limit=1`;
    const page = await (await fetch(url)).json();
    expect(page.items).toMatchObject([{ id: last.id, stage: '1/4 Final', venueNumber: 2 }]);
    const next = await (await fetch(`${url}&cursor=${encodeURIComponent(page.nextCursor)}`)).json();
    expect(next.items.map(b => b.id)).toEqual([first.id]);
    expect(next.items[0].stage).toBeUndefined();
    expect(next.nextCursor).toBeNull();
    const wrong = `${publicUrl()}/bouts/${other.id}/recording/${other.endedAt!.getTime()}`;
    expect((await fetch(`${wrong}/vod.m3u8`)).status).toBe(404);
    expect((await fetch(`${wrong}/preview.jpg`)).status).toBe(404);
  });

  it('привязывает запись к исходному ковру, проверяет приватность и отзывает запись при отмене финиша', async () => {
    const stream = await attachStream('recording', true);
    const broadcast = await prisma.broadcast.create({
      data: { streamId: stream.id, title: 'Ковёр', startedAt: new Date() },
    });
    await prisma.stream.update({
      where: { id: stream.id }, data: { recordingEnabled: true, currentBroadcastId: broadcast.id },
    });
    await prisma.venue.update({ where: { id: venueId }, data: { quad: 4 } });
    expect((await apply('start', 0)).status).toBe(200);
    await prisma.venue.update({ where: { id: venueId }, data: { quad: 1, streamId: null } });

    const finish = await apply('finish', 1, { redScore: 4, blueScore: 1 });
    expect(finish.status).toBe(200);
    const { endedAt, clipStatus } = await finish.json();
    expect(clipStatus).toBe('processing');
    const job = await prisma.boutRecording.findFirstOrThrow({ where: { boutId } });
    expect(job).toMatchObject({ broadcastId: broadcast.id, quad: 4, endedAt: new Date(endedAt), manifestPath: null });

    const card = async () => (await (await fetch(`${publicUrl()}/bouts`)).json()).items[0];
    const media = `${publicUrl()}/bouts/${boutId}/recording`;
    const endMs = new Date(endedAt).getTime();
    const get = (file: string, key?: string) =>
      fetch(`${media}/${key ? `private/${key}/` : ''}${endMs}/${file}`, { redirect: 'manual' });
    expect(await card()).toMatchObject({ status: 'finished', redScore: 4, blueScore: 1, recording: null });
    await prisma.boutRecording.update({
      where: { id: job.id }, data: { manifestPath: 'clip/vod.m3u8', nextAttemptAt: null },
    });
    expect(await studioBout()).toMatchObject({ clipStatus: 'ready' });
    expect((await card()).recording).toEqual({
      quad: 4, hlsUrl: `/api/v1/public/events/${eventId}/bouts/${boutId}/recording/${endMs}/vod.m3u8`,
      previewUrl: `/api/v1/public/events/${eventId}/bouts/${boutId}/recording/${endMs}/preview.jpg`,
    });
    const preview = await get('preview.jpg');
    expect(preview.headers.get('content-type')).toBe('image/jpeg');
    expect(await preview.text()).toBe('кадр');
    expect(s3.getObjectBuffer).toHaveBeenLastCalledWith('clip/preview.jpg');
    s3.getObjectBuffer.mockRejectedValueOnce(new Error('Нет превью'));
    expect((await get('preview.jpg')).status).toBe(404);
    const playlist = await get('vod.m3u8');
    expect(playlist.status).toBe(200);
    expect(playlist.headers.get('cache-control')).toBe('no-store');
    expect(await playlist.text()).toBe('#EXTM3U');
    const start = job.startedAt.getTime();
    const timing = { venueId, boutId, venueNumber: 1, redScore: 0, blueScore: 0, redWarnings: 0,
      blueWarnings: 0, delayMs: 8_000, overlay: true };
    await prisma.venue.update({ where: { id: venueId }, data: { overlayEnabled: true } });
    await prisma.timingPoint.createMany({ data: [
      { venueId, boutId, at: new Date(start - 90_000), state: { ...timing, at: start - 90_000 } },
      { venueId, boutId, at: job.startedAt, state: { ...timing, at: start, redScore: 2 } },
      { venueId, boutId: null, at: job.startedAt, state: { ...timing, at: start, boutId: null, redScore: 9 } },
      { venueId, boutId, at: job.endedAt!, state: { ...timing, at: endMs, redScore: 4, winner: 'red' } },
      { venueId, boutId, at: new Date(endMs + 100), state: { ...timing, at: endMs + 100, winner: 'red', redScore: 5 } },
      { venueId, boutId, at: new Date(endMs + 2500), state: { ...timing, at: endMs + 2500, winner: 'red', redScore: 6 } },
    ] });
    expect((await card()).recording).toMatchObject({ hasTiming: true });
    const firstFrame = start - 8_200;
    const duration = (endMs - firstFrame + 2000) / 1000;
    s3.getObjectText.mockResolvedValueOnce(`#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:${new Date(firstFrame).toISOString()}\n#EXTINF:${duration},\n`);
    const board = await get('timing');
    expect(board.status).toBe(200);
    expect(board.headers.get('cache-control')).toBe('no-store');
    expect(await board.json()).toMatchObject({
      videoStartMs: firstFrame, settings: { venueId, overlay: true },
      points: [{ redScore: 0, boutId }, { redScore: 2, boutId }, { redScore: 4, winner: 'red', boutId },
        { redScore: 5, winner: 'red', boutId }],
    });
    expect((await fetch(`${media}/${endMs + 1}/timing`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/v1/public/events/other/bouts/${boutId}/recording/${endMs}/timing`)).status).toBe(404);
    const download = await get('download.mp4');
    expect(download.status).toBe(302);
    expect(download.headers.get('location')).toBe('https://media.example/download.mp4');

    await prisma.boutRecording.update({
      where: { id: job.id }, data: { manifestPath: `clip/partial-${endMs - 1}.m3u8` },
    });
    expect(await studioBout()).toMatchObject({ clipStatus: 'partial' });
    expect((await card()).recording).toMatchObject({ partial: true, quad: 4 });
    s3.getObjectText.mockResolvedValueOnce(`#EXTM3U\n#EXTINF:${(endMs - 1 - firstFrame) / 1000},\n`);
    const partial = await (await get('timing')).json();
    expect(partial.videoStartMs).toBe(firstFrame);
    expect(partial.points.some((point: { winner?: string }) => point.winner)).toBe(false);
    expect((await get('vod.m3u8')).status).toBe(200);

    await prisma.stream.update({
      where: { id: stream.id }, data: { isPublic: false, previewKey: 'current-key' },
    });
    expect((await card()).recording).toBeNull();
    expect((await get('vod.m3u8?key=current-key')).status).toBe(404);
    expect((await get('timing')).status).toBe(404);
    expect((await get('download.mp4')).status).toBe(404);
    expect((await get('preview.jpg')).status).toBe(404);
    expect((await get('download.mp4', 'old-key')).status).toBe(404);
    expect((await get('download.mp4', 'current-key')).status).toBe(302);
    expect((await get('archive.mp4', 'current-key')).status).toBe(404);

    expect((await apply('undo', 2)).status).toBe(200);
    expect(await studioBout()).toMatchObject({ clipStatus: 'linked' });
    expect(await card()).toMatchObject({ status: 'live', recording: null });
    expect((await get('vod.m3u8', 'current-key')).status).toBe(404);
    expect((await get('timing')).status).toBe(404);
    expect((await get('preview.jpg', 'current-key')).status).toBe(404);
  });

  it('проверяет сессию, принадлежность турнира и формат счёта', async () => {
    expect((await fetch(orgUrl())).status).toBe(401);
    expect((await fetch(orgUrl(), { headers: { Cookie: `access_token=${outsider}` } })).status).toBe(404);
    expect((await apply('start', 0, { token: outsider })).status).toBe(404);
    expect((await apply('finish', 0, { redScore: null, blueScore: 0 })).status).toBe(400);
    expect((await apply('finish', 0, { redScore: 3 })).status).toBe(400);
    expect(await prisma.boutScoreAction.count({ where: { boutId } })).toBe(0);
  });

  it('разрешает ручной старт и итог пары Arena только после появления обоих участников', async () => {
    expect(await studioBout()).not.toHaveProperty('waitingForArena');
    const [red, blue] = await Promise.all(['Громов', 'Ветров'].map(lastName => {
      const athlete = { lastName, firstName: 'Антон' };
      return prisma.athlete.create({ data: { orgId, ...athlete, identityKey: athleteIdentityKey(athlete) } });
    }));
    await prisma.bout.update({
      where: { id: boutId }, data: { externalId: 'uww:cup:final', arenaNumber: 24, redAthleteId: red.id },
    });
    const score = { redScore: 2, blueScore: 0 };
    for (const response of [await apply('start', 0), await apply('finish', 0, score)]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'INVALID_SCORE_ACTION', message: expect.stringContaining('Arena'),
      });
    }
    expect(await studioBout()).toMatchObject({
      status: 'waiting', revision: 0, redScore: 0, canUndo: false, waitingForArena: true,
    });

    await prisma.bout.update({
      where: { id: boutId }, data: { blueAthleteId: blue.id, scoreboardRevision: { increment: 1 } },
    });
    expect(await studioBout()).not.toHaveProperty('waitingForArena');
    expect((await apply('start', 1)).status).toBe(200);
    expect((await apply('finish', 2, score)).status).toBe(200);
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

  it('синхронизирует таймер через сокет и снимок, не меняя счёт и историю отмен', async () => {
    expect((await apply('start', 0)).status).toBe(200);
    socket = io(`${baseUrl}/scoreboard`, { transports: ['websocket'] });
    await receive(socket, 'connect');
    await socket.timeout(2000).emitWithAck('join', { eventId });
    expect((await apply('resetClock', 1, { durationSeconds: 0 })).status).toBe(400);
    expect((await apply('resumeClock', 1, { token: outsider })).status).toBe(404);
    const [message, response] = await Promise.all([receive(socket, 'bout_score'), apply('resumeClock', 1)]);
    expect(response.status).toBe(200);
    expect(message).toMatchObject({ revision: 2, clock: { period: 1, running: true, durationSeconds: 180 } });
    expect((await apply('pauseClock', 1)).status).toBe(409);
    const paused = await (await apply('pauseClock', 2)).json();
    expect(paused.clock.running).toBe(false);
    expect((await snapshot()).items[0].clock).toEqual(paused.clock);
    const next = await (await apply('nextPeriod', 3, { durationSeconds: 90 })).json();
    expect(next).toMatchObject({ revision: 4, redScore: 0, blueScore: 0, canUndo: true,
      clock: { period: 2, running: false, remainingMs: 90000 } });
    expect((await apply('undo', 4)).status).toBe(200);
  });

  it('доставляет решения секретаря зрителям и не перезаписывает границы клипа при исправлении', async () => {
    const [red, blue] = await Promise.all(['Орлов', 'Соколов'].map(lastName => {
      const athlete = { lastName, firstName: 'Иван' };
      return prisma.athlete.create({ data: { orgId, ...athlete, identityKey: athleteIdentityKey(athlete) } });
    }));
    await prisma.bout.update({ where: { id: boutId }, data: { redAthleteId: red.id, blueAthleteId: blue.id } });
    await prisma.organization.update({
      where: { id: orgId }, data: { secretaryUntil: new Date(Date.now() + 60_000) },
    });
    await prisma.event.update({ where: { id: eventId }, data: { secretaryProfile: 'greco-roman-v1' } });
    const stream = await attachStream('wrestling', true);
    const broadcast = await prisma.broadcast.create({
      data: { streamId: stream.id, title: 'Ковёр', startedAt: new Date() },
    });
    await prisma.stream.update({
      where: { id: stream.id }, data: { recordingEnabled: true, currentBroadcastId: broadcast.id },
    });
    const desk = `${baseUrl}/v1/secretary/events/${eventId}/venues/${venueId}/bouts/${boutId}/actions`;
    const send = (revision: number, decision: object) => fetch(desk, {
      method: 'POST', headers: { Authorization: `Bearer ${organizer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ commandId: randomUUID(), assignmentVersion: 0, revision, ...decision }),
    });
    expect((await apply('start', 0)).status).toBe(409);
    expect((await changeEvent('start')).status).toBe(200);
    expect((await send(0, { kind: 'start' })).status).toBe(200);
    expect((await apply('score', 1, { redScore: 90, blueScore: 0 })).status).toBe(409);
    expect((await apply('undo', 1)).status).toBe(409);
    expect((await changeEvent('finish')).status).toBe(409);
    expect((await send(1, { kind: 'score', corner: 'red', points: 4, reason: 'action' })).status).toBe(200);
    expect((await send(2, { kind: 'undo' })).status).toBe(200);
    expect((await send(3, { kind: 'score', corner: 'red', points: 1, reason: 'sanction' })).status).toBe(200);
    expect(await prisma.boutScoreAction.count({ where: { boutId, kind: 'score', undoneBy: null } })).toBe(0);
    socket = io(`${baseUrl}/scoreboard`, { transports: ['websocket'] });
    await receive(socket, 'connect');
    await expect(socket.timeout(2000).emitWithAck('join', { eventId })).resolves.toEqual({ ok: true });
    const warning = { kind: 'warning', corner: 'red' };
    const [notice, warned] = await Promise.all([receive(socket, 'bout_score'), send(4, warning)]);
    expect(warned.status).toBe(200);
    expect(notice).toMatchObject({ venueId, revision: 5, redWarnings: 1, redScore: 1, leader: 'red' });
    expect((await send(5, warning)).status).toBe(200);
    expect((await send(6, warning)).status).toBe(400);
    const [result, finished] = await Promise.all([
      receive(socket, 'bout_status'), send(6, { ...warning, confirmThird: true }),
    ]);
    expect(finished.status).toBe(200);
    expect(result).toMatchObject({ revision: 7, redWarnings: 3, winner: 'blue', victoryMethod: 'warnings' });
    const recording = await prisma.boutRecording.findFirstOrThrow({ where: { boutId } });
    expect(recording).toMatchObject({ broadcastId: broadcast.id, endedAt: expect.any(Date) });
    const [corrected, response] = await Promise.all([receive(socket, 'bout_score'), send(7, {
      kind: 'correct', method: 'fall', corner: 'red', redScore: 1, blueScore: 0, reason: 'Закрытый протокол',
    })]);
    expect(response.status).toBe(200);
    expect(corrected).toMatchObject({ revision: 8, winner: 'red', victoryMethod: 'fall', recentActions: [] });
    expect(JSON.stringify(corrected)).not.toContain('Закрытый протокол');
    expect(corrected).toEqual({ eventId, ...(await snapshot()).items[0] });
    expect(await prisma.boutRecording.findFirst({ where: { boutId } })).toEqual(recording);
    expect((await changeEvent('finish')).status).toBe(200);
    expect((await send(8, { kind: 'undo' })).status).toBe(409);
  });

  it('записывает начало, счёт и итог и доставляет их зрителю за две секунды', async () => {
    socket = io(`${baseUrl}/scoreboard`, { transports: ['websocket'] });
    await receive(socket, 'connect');
    await expect(socket.timeout(2000).emitWithAck('join', { eventId })).resolves.toEqual({ ok: true });

    const [live, started] = await Promise.all([receive(socket, 'bout_status'), apply('start', 0)]);
    expect(started.status).toBe(200);
    expect(live).toMatchObject({ id: boutId, status: 'live', revision: 1 });
    const firstStart = await started.json();
    expect((await eventRow()).startedAt?.toISOString()).toBe(firstStart.startedAt);
    const tournamentStarted = await prisma.tournamentStarted.findUniqueOrThrow({ where: { eventId } });
    expect(tournamentStarted.startedAt.toISOString()).toBe(firstStart.startedAt);
    expect(await fetch(publicUrl()).then((res) => res.json())).toMatchObject({ status: 'live', isLive: true });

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

  it('запускает опубликованный турнир вручную, сохраняя исходное время при повторе', async () => {
    expect(await fetch(publicUrl()).then((res) => res.json())).toMatchObject({ status: 'waiting', isLive: false });
    expect(await snapshot()).toMatchObject({ items: [{ id: boutId, status: 'waiting' }] });
    expect((await changeEvent('start', outsider)).status).toBe(404);

    const started = await changeEvent('start');
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ status: 'live', isPublished: true });
    const first = await eventRow();
    expect(first.startedAt).toBeInstanceOf(Date);

    expect((await changeEvent('start')).status).toBe(200);
    expect((await apply('start', 0)).status).toBe(200);
    expect((await eventRow()).startedAt).toEqual(first.startedAt);
  });

  it('отклоняет старт черновика и сохраняет публикацию под управлением мастера', async () => {
    await prisma.event.update({ where: { id: eventId }, data: { publishedAt: null } });
    expect((await fetch(publicUrl())).status).toBe(404);
    for (const response of [await changeEvent('start'), await apply('start', 0)]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'EVENT_NOT_PUBLISHED' });
    }
    expect(await eventRow()).toMatchObject({ startedAt: null, publishedAt: null });
    expect(await prisma.boutScoreAction.count({ where: { boutId } })).toBe(0);
  });

  it('завершает турнир вручную, сохраняя публичные итоги и запрещая повторный старт', async () => {
    expect((await changeEvent('finish')).status).toBe(409);
    expect((await apply('start', 0)).status).toBe(200);
    expect((await apply('finish', 1, { redScore: 2, blueScore: 0 })).status).toBe(200);
    expect((await changeEvent('finish', outsider)).status).toBe(404);

    const finished = await changeEvent('finish');
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ status: 'finished' });
    const { endedAt } = await eventRow();
    expect(endedAt).toBeInstanceOf(Date);
    expect(await fetch(publicUrl()).then((res) => res.json())).toMatchObject({ status: 'finished', isLive: false });
    expect(await snapshot()).toMatchObject({ items: [{ id: boutId, status: 'finished', redScore: 2 }] });

    expect((await changeEvent('finish')).status).toBe(200);
    for (const response of [await changeEvent('start'), await apply('undo', 2)]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'EVENT_FINISHED' });
    }
    expect((await eventRow()).endedAt).toEqual(endedAt);
  });

  it('согласует конкурентные старт схватки и завершение турнира', async () => {
    expect((await changeEvent('start')).status).toBe(200);
    const [started, finished] = await Promise.all([apply('start', 0), changeEvent('finish')]);
    expect(finished.status).toBe(200);
    const [{ endedAt }, bout, actions] = await Promise.all([
      eventRow(), prisma.bout.findUniqueOrThrow({ where: { id: boutId } }),
      prisma.boutScoreAction.count({ where: { boutId } }),
    ]);
    if (started.status === 200) {
      expect(bout.startedAt?.getTime()).toBeLessThanOrEqual(endedAt!.getTime());
      expect(actions).toBe(1);
    } else {
      expect(started.status).toBe(409);
      expect(await started.json()).toMatchObject({ code: 'EVENT_FINISHED' });
      expect(bout.startedAt).toBeNull();
      expect(actions).toBe(0);
    }
  });

  it('начинает турнир при publish связанного потока его организации', async () => {
    const stream = await attachStream('publication');
    const extraEvent = (org: string, dates: { publishedAt: Date | null; endedAt?: Date }) => prisma.event.create({
      data: {
        orgId: org, title: 'Другой турнир', sport: 'Борьба', level: 'local', startsOn: date, endsOn: date, ...dates,
        venues: { create: { number: 1, streamId: stream.id } },
      },
    });
    const [closed, draft, foreign] = await Promise.all([
      extraEvent(orgId, { publishedAt: date, endedAt: date }),
      extraEvent(orgId, { publishedAt: null }),
      extraEvent(otherOrgId, { publishedAt: date }),
    ]);
    await app.get(StreamService).handleWebhook('live/owner/publication', 'publish');

    const deadline = Date.now() + 2000;
    let event = await eventRow();
    while (!event.startedAt && Date.now() < deadline) {
      await delay(20);
      event = await eventRow();
    }
    expect(event.startedAt).toBeInstanceOf(Date);
    expect(await prisma.tournamentStarted.findMany({
      where: { eventId: { in: [eventId, closed.id, draft.id, foreign.id] } },
    })).toEqual([{ eventId, startedAt: event.startedAt }]);
    for (const { id } of [closed, draft, foreign]) expect((await eventRow(id)).startedAt).toBeNull();
    expect((await eventRow(closed.id)).endedAt).toEqual(date);
  });

  it('автоматически завершает турнир после полуночи в его часовом поясе и ухода потока из эфира', async () => {
    await prisma.event.update({
      where: { id: eventId }, data: { timeZone: 'Asia/Novosibirsk', startedAt: date },
    });
    const lifecycle = app.get(EventLifecycleService);
    const midnight = new Date('2026-12-10T17:00:00Z');
    await lifecycle.finishExpired(new Date(midnight.getTime() - 1));
    expect((await eventRow()).endedAt).toBeNull();

    const stream = await attachStream('overtime', true);
    await lifecycle.finishExpired(midnight);
    expect((await eventRow()).endedAt).toBeNull();

    await prisma.stream.update({ where: { id: stream.id }, data: { isLive: false } });
    await lifecycle.finishExpired(midnight);
    await lifecycle.finishExpired(new Date('2026-12-11T00:00:00Z'));
    expect(await eventRow()).toMatchObject({ publishedAt: date, startedAt: date, endedAt: midnight });
  });

  it('закрывает турнир без видео, который так и не начался, после дня окончания', async () => {
    const lifecycle = app.get(EventLifecycleService);
    await lifecycle.finishExpired(new Date('2026-12-10T23:59:59.999Z'));
    expect((await eventRow()).endedAt).toBeNull();

    const midnightUtc = new Date('2026-12-11T00:00:00Z');
    await lifecycle.finishExpired(midnightUtc);
    expect(await eventRow()).toMatchObject({ startedAt: null, endedAt: midnightUtc });
    expect((await apply('start', 0)).status).toBe(409);
    expect(await prisma.boutScoreAction.count({ where: { boutId } })).toBe(0);
  });

  it('принимает только итог, отменяет его новой записью и восстанавливает исходное состояние', async () => {
    const finished = await apply('finish', 0, { redScore: 3, blueScore: 1 });
    expect(finished.status).toBe(200);
    expect((await eventRow()).startedAt).toBeNull();
    expect(await finished.json()).toMatchObject({ status: 'finished', startedAt: null, redScore: 3, canUndo: true, clipStatus: 'no_start' });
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
