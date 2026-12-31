import { SessionAccessService } from '../auth/session-access.service';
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
  const size = 3_858_898_625;
  const etag = '"object-1"';
  const key = 'archive/club/mat/b1/download.mp4';
  let originPath: string;
  const publicPath = '/v1/public/orgs/club/streams/mat/broadcasts/b1/recording/hls/download.mp4';
  const registry = new Registry();
  let db: PrismaClient;
  let app: INestApplication;
  let base: string;

  const play = (path = publicPath, extra = {}) => fetch(base + path, {
    redirect: 'manual', headers: { Range: 'bytes=0-2', ...extra },
  });
  const origin = (path = originPath, method = 'GET') => fetch(base + path, { method, redirect: 'manual' });
  const internal = (url: string) => new URL(url).pathname.replace('/vod/v1/', '/v1/internal/archive-cdn/');
  const playlist = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n' +
    '#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-MAP:URI="download.mp4",BYTERANGE="3@0"\n' +
    '#EXTINF:6.000,\n#EXT-X-BYTERANGE:3@3000000000\ndownload.mp4\n#EXT-X-ENDLIST\n';
  const vodPath = publicPath.replace('download.mp4', 'vod.m3u8');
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
      LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru', ARCHIVE_CDN_BROADCASTS: 'b1',
      ARCHIVE_CDN_SIGNING_KEY: 'only-a-test-key-never-use-this-value',
    });
    // Реальное чтение Prisma без запуска фоновой обработки каталога /recordings.
    const recording = new RecordingService(db as PrismaService, s3 as any);
    const moduleRef = await Test.createTestingModule({
      controllers: [ArchiveCdnController, RecordingController],
      providers: [
        { provide: SessionAccessService, useValue: { check: jest.fn() } },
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
    s3.getObjectText.mockImplementation(async (name: string) =>
      name.endsWith('/vod.m3u8') ? playlist : '#EXTM3U\nvod.m3u8\n');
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
    const text = await (await fetch(base + vodPath)).text();
    originPath = internal(text.match(/#EXT-X-MAP:URI="([^"]+)"/)[1]);
    jest.clearAllMocks();
    registry.resetMetrics();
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

  it('плейлист адресует init и фрагмент на общем CDN без запроса Range к нему', async () => {
    const response = await fetch(base + vodPath);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toMatch(/#EXT-X-MAP:URI="https:\/\/test\.cdn\.twcstorage\.ru\/vod\/v1\/b1\/Im9iamVjdC0xIg\/0-2\/[\w-]{43}\.m4s"/);
    expect(text).toMatch(/#EXTINF:6.000,\nhttps:\/\/test\.cdn\.twcstorage\.ru\/vod\/v1\/b1\/Im9iamVjdC0xIg\/3000000000-3000000002\/[\w-]{43}\.m4s\n/);
    expect(text).not.toContain('BYTERANGE');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('сжимает только плейлист CDN при поддержке gzip, сохраняя исходные байты', async () => {
    const request = (path: string, value: string) => fetch(base + path, { headers: { 'Accept-Encoding': value } });
    const zipped = await request(vodPath, 'gzip, deflate');
    const plain = await request(vodPath, 'gzip;q=0, identity');
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    expect(zipped.headers.get('vary')).toContain('Accept-Encoding');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(plain.headers.get('vary')).toContain('Accept-Encoding');
    expect(await zipped.text()).toBe(await plain.text());
    const direct = await request(vodPath + '?delivery=s3', 'gzip');
    expect(direct.headers.get('content-encoding')).toBeNull();
    expect(await direct.text()).toBe(playlist);
  });

  it.each(['mat', ''])('использует общий ключ кэша до смены ETag, канал "%s"', async slug => {
    await db.stream.update({ where: { id: 's' }, data: { slug } });
    const path = slug ? publicPath : publicPath.replace('/streams/mat', '');
    const vod = path.replace('download.mp4', 'vod.m3u8');
    const master = await play(path.replace('download.mp4', 'master.m3u8'));
    expect(await master.text()).toBe('#EXTM3U\nvod.m3u8\n');
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
    const first = await (await fetch(base + vod)).text();
    expect(await (await fetch(base + vod)).text()).toBe(first);
    expect(s3.getObjectMetadata).toHaveBeenCalledWith(key, expect.any(AbortSignal));
    s3.getObjectMetadata.mockResolvedValueOnce({ size, etag: '"other"' });
    expect(await (await fetch(base + vod)).text()).not.toBe(first);
    s3.openObjectRange.mockRejectedValueOnce({ $metadata: { httpStatusCode: 412 } });
    expect((await origin()).status).toBe(404);
  });

  it('обход CDN, старый сегмент, HEAD и прямой запрос MP4 сохраняют выдачу S3', async () => {
    const direct = await fetch(base + vodPath, { headers: { 'X-Archive-CDN-Bypass': '1' } });
    expect(await direct.text()).toBe(playlist);
    for (const response of [
      await play(), await play(publicPath.replace('download.mp4', 'slot-1/seg.mp4')),
      await fetch(base + publicPath, { redirect: 'manual', method: 'HEAD', headers: { range: 'bytes=0-2' } }),
      await fetch(base + publicPath, { redirect: 'manual' }),
    ]) expect(response.headers.get('location')).toBe('https://storage.example.test/object');
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
  });

  it('после ошибки плеера обновляет адрес варианта в master и возвращает исходный VOD', async () => {
    const master = await fetch(base + publicPath.replace('download.mp4', 'master.m3u8?delivery=s3'));
    expect(await master.text()).toBe('#EXTM3U\nvod.m3u8?delivery=s3\n');
    const vod = await fetch(base + vodPath + '?delivery=s3');
    expect(await vod.text()).toBe(playlist);
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
    s3.getObjectText.mockResolvedValueOnce('#EXTM3U\nslot-1/index.m3u8\n');
    expect(await (await fetch(base + publicPath.replace('download.mp4', 'master.m3u8?delivery=s3'))).text())
      .toBe('#EXTM3U\nslot-1/index.m3u8\n');
  });

  it('закрытие и ротация ключа отзывают доступ, корректный приватный путь остаётся на S3', async () => {
    const privatePath = publicPath.replace('/broadcasts/', '/private/owner/broadcasts/');
    expect((await play(privatePath)).status).toBe(404);
    await db.stream.update({ where: { id: 's' }, data: { isPublic: false, previewKey: 'owner' } });
    expect((await play()).status).toBe(404);
    expect((await origin()).status).toBe(404);
    expect(await (await fetch(base + privatePath.replace('download.mp4', 'vod.m3u8'))).text()).toBe(playlist);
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
    const vod = await fetch(base + vodPath);
    expect(vod.status).toBe(expected === 302 ? 200 : 404);
    if (vod.ok) expect(await vod.text()).toBe(playlist);
    const res = await play();
    expect(res.status).toBe(expected);
    expect(res.headers.get('location')).toBe(expected === 302 ? 'https://storage.example.test/object' : null);
    expect(s3.getObjectMetadata).not.toHaveBeenCalled();
  });

  it('отклоняет подмену подписи, адреса, версии или диапазона до обращения к БД', async () => {
    const lookup = jest.spyOn(db.recording, 'findFirst');
    try {
      for (const path of [
        originPath + '?key=fake', originPath + '/', originPath.replace('/b1/', '/other/'),
        originPath.replace('/b1/', '/%621/'), originPath.replace('/b1/', '/private%2Fb1/'),
        originPath.replace('/0-2/', '/0-3/'), originPath.replace('/0-2/', '/00-2/'),
        originPath.replace('/0-2/', '/0-16777216/'), originPath.replace('Im9iamVjdC0xIg', 'Im90aGVyIg'),
        originPath.replace(/[\w-]+\.m4s$/, 'x'.repeat(43) + '.m4s'),
      ]) {
        expect((await origin(path)).status).toBe(404);
      }
      expect(lookup).not.toHaveBeenCalled();
      expect(s3.openObjectRange).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('отклоняет чужой ключ в БД и выход за конец объекта', async () => {
    await db.recording.updateMany({ data: { fileSize: 2n } });
    expect((await origin()).status).toBe(404);
    await db.recording.updateMany({ data: { fileSize: BigInt(size), manifestPath: 'archive/club/../private/master.m3u8' } });
    expect((await origin()).status).toBe(404);
    expect(s3.openObjectRange).not.toHaveBeenCalled();
  });

  it('HEAD проверяет версию и сообщает размер одного фрагмента без передачи тела', async () => {
    const head = await origin(originPath, 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(head.headers.get('content-length')).toBe('3');
    expect(head.headers.get('content-type')).toBe('video/mp4');
    expect(head.headers.get('cache-control')).toBe('no-store');
    s3.getObjectMetadata.mockResolvedValueOnce({ size, etag: '"another"' });
    expect((await origin(originPath, 'HEAD')).status).toBe(404);
    expect(s3.openObjectRange).not.toHaveBeenCalled();
  });

  it.each([0, 3_000_000_000])('фрагмент от байта %i возвращается отдельным файлом, без immutable', async start => {
    const vod = await (await fetch(base + vodPath)).text();
    const path = start ? internal(vod.split('\n').find(l => l.startsWith('https://'))) : originPath;
    const response = await origin(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe('3');
    expect(response.headers.get('content-range')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=5, must-revalidate');
    expect(await response.text()).toBe('abc');
    expect(s3.openObjectRange).toHaveBeenCalledWith(key, start, start + 2, etag, expect.any(AbortSignal));
    const metrics = await registry.metrics();
    expect(metrics).toContain('archive_cdn_origin_bytes_total 3');
    expect(metrics).toContain('archive_cdn_origin_block_seconds_count{result="200"} 1');
    expect(metrics).not.toContain('download.mp4');
  });

  it('отклоняет расхождение размера, 404/412 и сбои S3, допускает повтор после восстановления', async () => {
    s3.getObjectMetadata.mockResolvedValueOnce({ size: size - 1, etag });
    expect((await fetch(base + vodPath)).status).toBe(502);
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
