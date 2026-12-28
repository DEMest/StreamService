import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { SessionAccessService } from '../auth/session-access.service';
import { ChatGateway } from '../chat/chat.gateway';
import { ChatService } from '../chat/chat.service';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { OrgController } from '../org/org.controller';
import { OrgService } from '../org/org.service';
import { PrismaService } from '../prisma/prisma.service';
import { LiveAccessCache } from '../recording/live-access-cache';
import { ArchiveCdnService } from '../recording/archive-cdn.service';
import { RecordingController } from '../recording/recording.controller';
import { RecordingService } from '../recording/recording.service';
import { SeoPingService } from '../seo/seo-ping.service';
import { StatsService } from '../stats/stats.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ExecutorStreamController } from './executor-stream.controller';
import { StreamController } from './stream.controller';
import { StreamService } from './stream.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('выборочный доступ к каналам через HTTP и PostgreSQL', () => {
  const schema = 'executor_stream_' + randomUUID().replaceAll('-', '');
  const list = '/v1/me/streams';
  const streams = '/v1/org/streams';
  const media = {
    replaceStreamPaths: jest.fn(), setStreamRecording: jest.fn(),
    listReadyPaths: jest.fn().mockResolvedValue(new Set()),
  };
  const upload = jest.fn();
  const signedUrl = jest.fn(async () => 'https://storage.example.test/recording');
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let orgId: string;
  let executorId: string;
  let streamId: string;
  let revokeAt: 'afterGuard' | 'beforeUpdate' | undefined;
  let account: string;
  let owner: string;
  let assigned: string;
  let hidden: string;
  let foreign: string;
  let archive: string;
  let hiddenArchive: string;
  let key: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    // Удаляем право строго между шагами одного HTTP-запроса, без таймеров.
    const database = prisma.$extends({ query: {
      executorStream: {
        async findFirst({ args, query }) {
          const row = await query(args);
          if (revokeAt === 'afterGuard') await prisma.executorStream.deleteMany({ where: { executorId } });
          return row;
        },
      },
      stream: {
        async update({ args, query }) {
          if (revokeAt === 'beforeUpdate') await prisma.executorStream.deleteMany({ where: { executorId } });
          return query(args);
        },
      },
    } });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: randomUUID() })],
      controllers: [ExecutorStreamController, StreamController, OrgController, RecordingController],
      providers: [
        AccountSessionsService, SessionAccessService, StreamService, OrgService,
        { provide: PrismaService, useValue: database },
        { provide: MediamtxService, useValue: media },
        { provide: ChatService, useValue: {} },
        { provide: ChatGateway, useValue: { accessChanged: jest.fn(), getViewers: () => 1 } },
        { provide: StatsService, useValue: { getSnapshot: () => ({ viewers: 1 }) } },
        { provide: ArchiveCdnService, useValue: {} },
        { provide: RecordingService, useValue: { getRecordingKeyPrefix: () => 'test' } },
        { provide: LiveAccessCache, useValue: { invalidate: jest.fn() } },
        { provide: S3Service, useValue: { getPresignedUrl: signedUrl } },
        { provide: ImageService, useValue: { upload } },
        { provide: EventLifecycleService, useValue: {} },
        { provide: SeoPingService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();

    const [org, other] = await Promise.all(['club', 'other'].map(slug =>
      prisma.organization.create({ data: { slug, name: slug, passwordHash: 'fixture' } })));
    orgId = org.id;
    owner = app.get(JwtService).sign({ role: 'org_admin', sub: org.id, orgId, orgSlug: org.slug });
    const personal = await prisma.account.create({ data: {
      displayName: 'Оператор', email: 'operator@example.test', passwordHash: 'fixture',
      emailVerifiedAt: new Date(), consentAt: new Date(), consentVersion,
    } });
    account = (await app.get(AccountSessionsService).open(personal.id, 0)).accessToken;
    const [one, two, three] = await Promise.all([org, org, other].map(({ id }, index) =>
      prisma.stream.create({ data: {
        name: 'Канал ' + index, slug: 'camera-' + index, orgId: id,
        isPublic: false, ingestKey: randomUUID(), previewKey: randomUUID(),
        broadcasts: { create: { title: 'Архив', startedAt: new Date(0), endedAt: new Date() } },
      }, include: { broadcasts: true } })));
    key = one.ingestKey;
    streamId = one.id;
    [assigned, hidden, foreign] = [one.id, two.id, three.id].map(id => streams + '/' + id);
    [archive, hiddenArchive] = [one, two].map(row => '/v1/org/broadcasts/' + row.broadcasts[0].id);
    const executor = await prisma.studioExecutor.create({ data: {
      nickname: 'Спорт', accountId: personal.id, orgId,
      streams: { create: { streamId: one.id } },
    } });
    executorId = executor.id;
  });

  afterEach(async () => {
    if (!revokeAt) return;
    revokeAt = undefined;
    await prisma.executorStream.createMany({ data: [{ executorId, streamId }], skipDuplicates: true });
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

  function send(path: string, method = 'GET', body?: object, token = account) {
    return fetch(base + path, {
      method, redirect: 'manual',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  }

  it('показывает в списке только выбранный канал без ключей, выдаёт ключ только с reveal', async () => {
    expect((await fetch(base + list)).status).toBe(401);
    expect((await send(list, 'GET', undefined, owner)).status).toBe(403);
    const response = await send(list);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const items = await response.json();
    expect(items).toMatchObject([{ slug: 'camera-0', orgName: 'club', isPublic: false }]);
    expect(JSON.stringify(items)).not.toMatch(/ingestKey|previewKey/);
    const detail = await (await send(assigned)).json();
    expect(detail).toMatchObject({ delegated: true, orgSlug: 'club', ingest: { srtPort: expect.any(Number) } });
    expect(detail.ingestKey).toBeUndefined();
    expect((await (await send(assigned + '?reveal=true')).json()).ingestKey).toBe(key);
    expect((await send(assigned, 'GET', undefined, owner)).status).toBe(200);
    expect((await send(foreign, 'GET', undefined, owner)).status).toBe(404);
  });

  it('после закрытия общего входа сохраняет исполнителю его канал и прежнюю личную сессию', async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { legacyLoginEnabled: false } });
    try {
      expect((await send(assigned, 'GET', undefined, owner)).status).toBe(401);
      expect((await send(assigned)).status).toBe(200);
      expect((await send(hidden)).status).toBe(404);
    } finally {
      await prisma.organization.update({ where: { id: orgId }, data: { legacyLoginEnabled: true } });
    }
  });

  it('разрешает настройку и смену ключей, закрывает чужие каналы, чат, удаление и организацию', async () => {
    for (const path of [hidden, foreign]) {
      for (const [action, method] of [['?reveal=true', 'GET'], ['/stats', 'GET'], ['/broadcasts', 'GET'],
        ['', 'PATCH'], ['/recording', 'PATCH'], ['/rotate-key', 'POST'], ['/rotate-preview-key', 'POST'],
        ['/stop', 'POST'], ['/preview', 'POST']]) {
        expect((await send(path + action, method)).status).toBe(404);
      }
    }
    for (const [path, method] of [[streams, 'GET'], [streams, 'POST'], [assigned, 'DELETE'], [assigned + '/chat/clear', 'POST'],
      [assigned + '/preview', 'DELETE'], ['/v1/org/me', 'GET'], ['/v1/org/settings', 'PATCH'], [archive, 'DELETE']]) {
      expect((await send(path, method)).status).toBe(403);
    }
    expect((await fetch(base + assigned + '/rotate-key', {
      method: 'POST', headers: { Cookie: 'access_token=' + account, Origin: 'https://foreign.example.test' },
    })).status).toBe(403);
    expect(media.replaceStreamPaths).not.toHaveBeenCalled();
    expect((await send(assigned + '/stats')).status).toBe(200);
    expect((await send(assigned, 'PATCH', { name: 'Новый канал' })).status).toBe(200);
    expect((await send(assigned + '/recording', 'PATCH', { enabled: true })).status).toBe(200);
    expect(media.setStreamRecording).toHaveBeenCalledWith('club', 'camera-0', true);
    expect((await send(assigned + '/rotate-preview-key', 'POST')).status).toBe(201);
    const rotated = await (await send(assigned + '/rotate-key', 'POST')).json();
    expect(rotated.ingestKey).toEqual(expect.any(String));
    expect(rotated.ingestKey).not.toBe(key);
    expect(media.replaceStreamPaths).toHaveBeenCalledTimes(1);
  });

  it('скачивает и переименовывает только записи разрешённого канала', async () => {
    expect((await send(assigned + '/broadcasts')).status).toBe(200);
    expect((await send(hiddenArchive + '/recording/download')).status).toBe(404);
    expect((await send(hiddenArchive, 'PATCH', { title: 'Чужой' })).status).toBe(404);
    expect((await send(hiddenArchive + '/preview', 'POST')).status).toBe(404);
    expect(signedUrl).not.toHaveBeenCalled();
    expect((await send(archive + '/recording/download')).status).toBe(302);
    expect(signedUrl).toHaveBeenCalledTimes(1);
    expect((await send(archive, 'PATCH', { title: 'Название записи' })).status).toBe(200);
  });

  it.each(['канала', 'записи'])('не заменяет превью %s, если доступ отозван во время загрузки', async target => {
    revokeAt = 'afterGuard';
    const body = new FormData();
    body.append('file', new Blob(['image'], { type: 'image/jpeg' }), 'preview.jpg');
    const path = target === 'канала' ? assigned : archive;
    const response = await fetch(base + path + '/preview', {
      method: 'POST', headers: { Authorization: 'Bearer ' + account }, body,
    });
    expect(response.status).toBe(404);
    expect(upload).not.toHaveBeenCalled();
  });

  it('не показывает ключ при отзыве между guard и чтением канала', async () => {
    revokeAt = 'afterGuard';
    expect((await send(assigned + '?reveal=true')).status).toBe(404);
  });

  it('при отзыве доступа перед сохранением команды не переключает запись в MediaMTX', async () => {
    const before = await prisma.stream.findUniqueOrThrow({ where: { id: streamId } });
    media.setStreamRecording.mockClear();
    revokeAt = 'beforeUpdate';
    const response = await send(assigned + '/recording', 'PATCH', {
      enabled: !before.recordingEnabled, expected: { broadcastId: null, pausedAt: null },
    });
    expect(response.status).toBe(404);
    expect(await prisma.stream.findUniqueOrThrow({ where: { id: streamId } })).toEqual(before);
    expect(media.setStreamRecording).not.toHaveBeenCalled();
  });

  it.each(['/rotate-key', '/rotate-preview-key', ''])('отзыв непосредственно перед UPDATE блокирует изменение %s', async path => {
    const readChannel = () => prisma.stream.findUniqueOrThrow({ where: { id: streamId } });
    const before = await readChannel();
    media.replaceStreamPaths.mockClear();
    revokeAt = 'beforeUpdate';
    const response = path ? await send(assigned + path, 'POST') : await send(assigned, 'PATCH', { isPublic: true });
    expect(response.status).toBe(404);
    expect(await readChannel()).toEqual(before);
    expect(media.replaceStreamPaths).not.toHaveBeenCalled();
  });

  it('сообщает о новом архиве, даже если автозапись началась и закончилась между опросами канала', async () => {
    const readChannel = async () => (await send(assigned)).json();
    expect(await readChannel()).toMatchObject({ latestRecordedBroadcastId: null });
    const short = await prisma.broadcast.create({ data: {
      streamId, title: 'Пробный эфир', startedAt: new Date(5000), endedAt: new Date(11000),
    } });
    expect(await readChannel()).toMatchObject({ latestRecordedBroadcastId: null });
    await prisma.recording.create({ data: { broadcastId: short.id } });
    expect(await readChannel()).toMatchObject({ latestRecordedBroadcastId: short.id });
  });

  it('оставляет паузу открытой для повтора, если MediaMTX не принял остановку записи', async () => {
    const pausedAt = new Date();
    const pause = await prisma.broadcast.create({ data: {
      streamId, title: 'Пауза', startedAt: new Date(0), pausedAt,
    } });
    const before = await prisma.stream.update({
      where: { id: streamId },
      data: { currentBroadcastId: pause.id, recordingEnabled: true, recordingMode: 'manual' },
    });
    media.setStreamRecording.mockRejectedValueOnce(new Error('unavailable'));
    const response = await send(assigned + '/recording', 'PATCH', {
      enabled: false, mode: 'auto', expected: { broadcastId: pause.id, pausedAt: pausedAt.toISOString() },
    });
    expect(await prisma.stream.findUniqueOrThrow({ where: { id: streamId } })).toEqual(before);
    expect(await prisma.broadcast.findUniqueOrThrow({ where: { id: pause.id } })).toEqual(pause);
    expect(response.status).toBe(503);
  });

  it('проверяет организацию и отзыв прав при повторном обращении с тем же JWT', async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { isActive: false } });
    expect(await (await send(list)).json()).toEqual([]);
    expect((await send(assigned)).status).toBe(404);
    await prisma.organization.update({ where: { id: orgId }, data: { isActive: true } });
    await prisma.executorStream.deleteMany({ where: { executorId } });
    expect(await (await send(list)).json()).toEqual([]);
    expect((await send(assigned + '?reveal=true')).status).toBe(404);
    expect((await send(assigned + '/rotate-key', 'POST')).status).toBe(404);
    expect((await send(archive + '/recording/download')).status).toBe(404);
  });
});
