import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { Registry } from 'prom-client';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { ArchiveCdnController } from './archive-cdn.controller';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService } from './archive-cdn.service';
import { LiveAccessCache } from './live-access-cache';
import { RecordingController } from './recording.controller';
import { RecordingService } from './recording.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('выдача архива через HTTP, PostgreSQL и источник CDN', () => {
  const schema = 'archive_cdn_' + randomUUID().replaceAll('-', '');
  const s3 = {
    getObjectMetadata: jest.fn(), openObjectRange: jest.fn(),
    getPresignedUrl: jest.fn().mockResolvedValue('https://storage.example.test/object'),
    getObjectText: jest.fn().mockResolvedValue('#EXTM3U\nvod.m3u8\n'),
  };
  const secret = 'fixture-origin-secret';
  const size = 3_858_898_625;
  const etag = '"object-1"';
  const key = 'archive/club/mat/b1/download.mp4';
  const originPath = '/v1/internal/archive-cdn/b1/Im9iamVjdC0xIg/download.mp4';
  const publicPath = '/v1/public/orgs/club/streams/mat/broadcasts/b1/recording/hls/download.mp4';
  const registry = new Registry();
  let db: PrismaClient;
  let app: INestApplication;
  let base: string;

  const play = (path = publicPath, extra = {}) => fetch(base + path, {
    redirect: 'manual', headers: { Range: 'bytes=0-2', ...extra },
  });
  const origin = (range = 'bytes=0-2', path = originPath, password = secret) => fetch(base + path, {
    headers: { 'X-Archive-Origin': password, ...(range && { Range: range }) }, redirect: 'manual',
  });
  function block(start = 0, end = 2) {
    return {
      $metadata: { httpStatusCode: 206 }, ETag: etag, ContentLength: end - start + 1,
      ContentRange: `bytes ${start}-${end}/${size}`, CacheControl: 'public, immutable',
      Body: Readable.from([Buffer.from('a'), Buffer.from('bc')]),
    };
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    db = new PrismaClient({ datasourceUrl: url.href });
    jest.replaceProperty(process, 'env', {
      ...process.env,
      ARCHIVE_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru', ARCHIVE_CDN_BROADCASTS: 'b1',
      ARCHIVE_CDN_SIGNING_KEY: 'fixture-signing-key', ARCHIVE_CDN_ORIGIN_SECRET: secret,
    });
    // Реальное чтение Prisma без запуска фоновой обработки каталога /recordings.
    const recording = new RecordingService(db as PrismaService, s3 as any);
    const moduleRef = await Test.createTestingModule({
      controllers: [ArchiveCdnController, RecordingController],
      providers: [
        ArchiveCdnService, LiveAccessCache,
        { provide: ArchiveCdnMetrics, useValue: new ArchiveCdnMetrics(registry) },
        { provide: PrismaService, useValue: db },
        { provide: S3Service, useValue: s3 },
        { provide: RecordingService, useValue: { getReadyRecording: recording.getReadyRecording.bind(recording) } },
        { provide: JwtService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    registry.resetMetrics();
    s3.getObjectMetadata.mockResolvedValue({ size, etag });
    s3.openObjectRange.mockImplementation(async (_key, start, end) => block(start, end));
    await db.organization.deleteMany();
    await db.organization.create({ data: {
      id: 'o', slug: 'club', name: 'Клуб', passwordHash: 'fixture',
      streams: { create: {
        id: 's', name: 'Ковёр', slug: 'mat', isPublic: true, ingestKey: randomUUID(),
        broadcasts: { create: {
          id: 'b1', title: 'Архив', startedAt: new Date(0), endedAt: new Date(),
          recordings: { create: {
            id: 'r', status: 'ready', fileSize: BigInt(size), manifestPath: 'archive/club/mat/b1/master.m3u8',
          } },
        } },
      } },
    } });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    if (db) {
      try {
        await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await db.$disconnect();
      }
    }
  });

  it.each(['mat', ''])('плейлист остаётся на API, MP4 получает свежий адрес, канал "%s"', async slug => {
    await db.stream.update({ where: { id: 's' }, data: { slug } });
    const path = slug ? publicPath : publicPath.replace('/streams/mat', '');
    const master = await play(path.replace('download.mp4', 'master.m3u8'));
    expect(await master.text()).toBe('#EXTM3U\nvod.m3u8\n');
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
    const response = await play(path);
    expect(response.status).toBe(302);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('location')).toMatch(
      /^https:\/\/test\.cdn\.twcstorage\.ru\/md5\([\w-]{22},\d+\)\/vod\/v1\/b1\/Im9iamVjdC0xIg\/download\.mp4$/,
    );
    expect(s3.getObjectMetadata).toHaveBeenCalledWith(key, expect.any(AbortSignal));
    s3.getObjectMetadata.mockResolvedValue({ size, etag: '"other"' });
    expect((await play(path)).headers.get('location')).not.toBe(response.headers.get('location'));
    expect((await origin()).status).toBe(404);
  });

  it('обход CDN, старый сегмент, HEAD и запрос без Range сохраняют выдачу S3', async () => {
    for (const response of [
      await play(publicPath, { 'X-Archive-CDN-Bypass': '1' }),
      await play(publicPath.replace('download.mp4', 'slot-1/seg.mp4')),
      await fetch(base + publicPath, { redirect: 'manual', method: 'HEAD', headers: { range: 'bytes=0-2' } }),
      await fetch(base + publicPath, { redirect: 'manual' }),
    ]) expect(response.headers.get('location')).toBe('https://storage.example.test/object');
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
  });

  it('закрытие и ротация ключа отзывают доступ, корректный приватный путь остаётся на S3', async () => {
    const privatePath = publicPath.replace('/broadcasts/', '/private/owner/broadcasts/');
    expect((await play(privatePath)).status).toBe(404);
    await db.stream.update({ where: { id: 's' }, data: { isPublic: false, previewKey: 'owner' } });
    expect((await play()).status).toBe(404);
    expect((await origin()).status).toBe(404);
    expect((await play(privatePath)).headers.get('location')).toBe('https://storage.example.test/object');
    await db.stream.update({ where: { id: 's' }, data: { previewKey: 'new' } });
    expect((await play(privatePath)).status).toBe(404);
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
    expect(s3.getPresignedUrl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['выключение организации', () => db.organization.updateMany({ data: { isActive: false } }), 404],
    ['открытый эфир', () => db.broadcast.updateMany({ data: { endedAt: null } }), 302],
    ['устаревшая запись', () => db.recording.updateMany({ data: { expiresAt: new Date() } }), 302],
    ['обработка', () => db.recording.updateMany({ data: { status: 'processing' } }), 404],
    ['удаление', () => db.broadcast.deleteMany(), 404],
  ] as const)('%s запрещает CDN', async (_title, revoke, expected) => {
    await revoke();
    expect((await origin()).status).toBe(404);
    const res = await play();
    expect(res.status).toBe(expected);
    expect(res.headers.get('location')).toBe(expected === 302 ? 'https://storage.example.test/object' : null);
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
  });

  it('требует один секрет, точный путь и разрешённый ID до обращения к БД', async () => {
    const lookup = jest.spyOn(db.recording, 'findFirst');
    try {
      expect((await fetch(base + originPath)).status).toBe(403);
      for (const password of ['wrong', secret + ', ' + secret]) {
        const denied = await origin('bytes=0-2', originPath, password);
        expect(denied.status).toBe(403);
        expect(denied.headers.get('cache-control')).toBe('no-store');
      }
      for (const path of [
        originPath + '?key=fake', originPath + '/', originPath.replace('b1', 'other'),
        originPath.replace('b1', '%621'), originPath.replace('b1', 'private%2Fb1'),
      ]) expect((await origin('bytes=0-2', path)).status).toBe(404);
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('отклоняет чужой ключ в БД, полное чтение и диапазоны больше одного блока', async () => {
    for (const range of ['', 'bytes=3-', 'bytes=2-1', 'bytes=0-1,4-5', 'bytes=0-1048576']) {
      expect((await origin(range)).status).toBe(400);
    }
    await db.recording.updateMany({ data: { manifestPath: 'archive/club/../private/master.m3u8' } });
    expect((await origin()).status).toBe(404);
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
  });

  it('HEAD не читает MP4, 416 сообщает полный размер', async () => {
    const head = await fetch(base + originPath, { method: 'HEAD', headers: { 'X-Archive-Origin': secret } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(head.headers.get('content-length')).toBe(String(size));
    expect(head.headers.get('etag')).toBe(etag);
    expect(head.headers.get('accept-ranges')).toBe('bytes');
    expect(head.headers.get('content-type')).toBe('video/mp4');
    const invalid = await origin(`bytes=${size}-${size + 1}`);
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe(`bytes */${size}`);
    expect(s3.openObjectRange).not.toHaveBeenCalled();
  });

  it.each([[0, 2], [size - 3, size + 8]])('206 от байта %i до %i, без immutable и без переполнения', async (start, end) => {
    const response = await origin(`bytes=${start}-${end}`);
    expect(response.status).toBe(206);
    expect(response.headers.get('content-length')).toBe('3');
    expect(response.headers.get('content-range')).toBe(`bytes ${start}-${start + 2}/${size}`);
    expect(response.headers.get('cache-control')).toBeNull();
    expect(response.headers.get('etag')).toBe(etag);
    expect(await response.text()).toBe('abc');
    expect(s3.openObjectRange).toHaveBeenCalledWith(key, start, start + 2, etag, expect.any(AbortSignal));
    const metrics = await registry.metrics();
    expect(metrics).toContain('archive_cdn_origin_bytes_total 3');
    expect(metrics).toContain('archive_cdn_origin_block_seconds_count{result="206"} 1');
    expect(metrics).not.toContain('download.mp4');
  });

  it('отклоняет расхождение размера, 404/412 и сбои S3, допускает повтор после восстановления', async () => {
    s3.getObjectMetadata.mockResolvedValueOnce({ size: size - 1, etag });
    expect((await origin()).status).toBe(502);
    for (const status of [404, 412, 503]) {
      s3.openObjectRange.mockRejectedValueOnce({ $metadata: { httpStatusCode: status } });
      const res = await origin();
      expect(res.status).toBe(status === 503 ? 502 : 404);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(await (await origin()).text()).toBe('abc');
  });

  it.each([
    { $metadata: { httpStatusCode: 200 } }, { ETag: '"other"' },
    { ContentLength: 4 }, { ContentRange: 'bytes 1-3/4' },
  ])('не отправляет блок с неверным ответом S3, случай %#', async fields => {
    const object = block();
    s3.openObjectRange.mockResolvedValueOnce({ ...object, ...fields });
    const res = await origin();
    expect(res.status).toBe(502);
    expect(object.Body.destroyed).toBe(true);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it.each(['ab', 'abcd'])('разрывает соединение при неверной длине тела "%s"', async body => {
    s3.openObjectRange.mockImplementationOnce(async () => ({ ...block(), Body: Readable.from([Buffer.from(body)]) }));
    await expect(origin().then(r => r.text())).rejects.toThrow();
    expect(await registry.metrics()).toContain('archive_cdn_origin_bytes_total 0');
  });

  it('отменяет чтение S3 при разрыве соединения с CDN', async () => {
    const body = new PassThrough();
    s3.openObjectRange.mockResolvedValueOnce({ ...block(), Body: body });
    body.write(Buffer.from('a'));
    const res = await origin();
    const signal: AbortSignal = s3.openObjectRange.mock.calls[0][4];
    const aborted = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()));
    await res.body.cancel();
    await aborted;
    expect(body.destroyed).toBe(true);
  });
});
