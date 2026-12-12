import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import * as sharp from 'sharp';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { LiveAccessCache } from '../recording/live-access-cache';
import { RecordingController } from '../recording/recording.controller';
import { RecordingService } from '../recording/recording.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { EventFeedController } from './event-feed.controller';
import { EventFeedService } from './event-feed.service';

describe('Медиа публичного турнира', () => {
  const prisma = {
    event: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'event', orgId: 'org', startsOn: new Date('2026-12-02'), endsOn: new Date('2026-12-02'),
        startedAt: new Date('2026-12-02T04:00:00Z'), endedAt: null, bouts: [],
        venues: [{
          id: 'venue', number: 1, name: null, quad: null,
          stream: { orgId: 'org', org: { slug: 'club' }, slug: '', isLive: true, isPublic: true, feedMode: 'single' },
        }],
      }),
    },
    stream: { findFirst: jest.fn() },
  };
  const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhd/index.m3u8\n';
  const s3 = { getObjectBuffer: jest.fn() };
  let app: INestApplication;
  let base: string;
  let fixtureDir: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EventFeedController, RecordingController],
      providers: [
        EventFeedService, LiveAccessCache,
        { provide: PrismaService, useValue: prisma },
        ImageService,
        { provide: ThumbnailService, useValue: {} },
        { provide: RecordingService, useValue: {} },
        { provide: S3Service, useValue: s3 },
        { provide: JwtService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;

    fixtureDir = fs.mkdtempSync(join(tmpdir(), 'event-hls-'));
    fs.mkdirSync(join(fixtureDir, 'hd'));
    fs.writeFileSync(join(fixtureDir, 'master.m3u8'), playlist);
    fs.writeFileSync(join(fixtureDir, 'hd/index.m3u8'), '#EXTM3U\n#EXTINF:2,\nseg00001.ts\n');
    fs.writeFileSync(join(fixtureDir, 'hd/seg00001.ts'), 'segment');

    const remap = (file: fs.PathLike) => typeof file === 'string' && file.startsWith('/hls/live/club/')
      ? join(fixtureDir, file.slice('/hls/live/club/'.length)) : file;
    const { existsSync, statSync, createReadStream } = fs;
    jest.spyOn(fs, 'existsSync').mockImplementation((file) => existsSync(remap(file)));
    jest.spyOn(fs, 'statSync').mockImplementation((file, options) => statSync(remap(file), options));
    jest.spyOn(fs, 'createReadStream').mockImplementation((file, options) => createReadStream(remap(file), options));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true });
  });

  it('отдаёт мобильную афишу в WebP и сохраняет оригинал в JPEG', async () => {
    const source = await sharp({
      create: { width: 900, height: 1125, channels: 3, background: '#843f34' },
    }).jpeg().toBuffer();
    prisma.event.findFirst.mockResolvedValueOnce({ posterPath: 'images/event/event.jpg' })
      .mockResolvedValueOnce({ posterPath: 'images/event/event.jpg' });
    s3.getObjectBuffer.mockResolvedValue(source);
    const posterUrl = `${base}/v1/public/events/event/poster`;

    const [original, mobile] = await Promise.all([fetch(posterUrl), fetch(`${posterUrl}/mobile`)]);

    expect(original.status).toBe(200);
    expect(original.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await original.arrayBuffer())).toEqual(source);
    expect(mobile.status).toBe(200);
    expect(mobile.headers.get('content-type')).toBe('image/webp');
    expect(mobile.headers.get('cache-control')).toBe('no-store');
    const image = Buffer.from(await mobile.arrayBuffer());
    expect(image.length).toBeLessThan(source.length);
    expect(await sharp(image).metadata()).toMatchObject({ format: 'webp', width: 540, height: 675 });
  });

  it('не читает файл мобильной афиши неопубликованного турнира', async () => {
    prisma.event.findFirst.mockResolvedValueOnce(null);
    s3.getObjectBuffer.mockClear();
    const response = await fetch(`${base}/v1/public/events/draft/poster/mobile`);

    expect(response.status).toBe(404);
    expect(prisma.event.findFirst).toHaveBeenLastCalledWith({
      where: { id: 'draft', publishedAt: { not: null }, org: { isActive: true } },
      select: { posterPath: true },
    });
    expect(s3.getObjectBuffer).not.toHaveBeenCalled();
  });

  it('открывает master из карточки, вложенный плейлист и сегмент по HTTP', async () => {
    prisma.stream.findFirst.mockResolvedValue({ isPublic: true, previewKey: null });
    const card = await fetch(`${base}/v1/public/events/event`);
    expect(card.status).toBe(200);
    const { venues } = await card.json();
    expect(venues[0].hlsUrl).toBe('/api/v1/public/orgs/club/live/hls/master.m3u8');

    // Прокси сайта передаёт в Nest URL без /api.
    const url = new URL(venues[0].hlsUrl.slice('/api'.length), base);
    const master = await fetch(url);
    expect(master.status).toBe(200);
    expect(master.headers.get('content-type')).toContain('application/vnd.apple.mpegurl');
    expect(await master.text()).toBe(playlist);
    expect(prisma.stream.findFirst).toHaveBeenLastCalledWith({
      where: { slug: '', org: { slug: 'club', isActive: true } },
      select: { isPublic: true, previewKey: true },
    });

    const variantUrl = new URL('hd/index.m3u8', url);
    const variant = await fetch(variantUrl);
    expect(variant.status).toBe(200);
    expect(await variant.text()).toContain('seg00001.ts');
    const segment = await fetch(new URL('seg00001.ts', variantUrl));
    expect(segment.status).toBe(200);
    expect(await segment.text()).toBe('segment');

    const otherStream = await fetch(new URL('other/master.m3u8', url));
    expect(otherStream.status).toBe(403);

    prisma.stream.findFirst.mockResolvedValue({ isPublic: false, previewKey: 'secret' });
    app.get(LiveAccessCache).invalidate();
    const privateStream = await fetch(url);
    expect(privateStream.status).toBe(404);
  });
});
