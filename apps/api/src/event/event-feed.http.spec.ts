import { SessionAccessService } from '../auth/session-access.service';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { LiveAccessCache } from '../recording/live-access-cache';
import { ArchiveCdnService } from '../recording/archive-cdn.service';
import { RecordingController } from '../recording/recording.controller';
import { RecordingService } from '../recording/recording.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { EventFeedController } from './event-feed.controller';
import { EventFeedService } from './event-feed.service';

describe('HLS из карточки турнира', () => {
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
  let app: INestApplication;
  let base: string;
  let fixtureDir: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EventFeedController, RecordingController],
      providers: [
        { provide: SessionAccessService, useValue: { check: jest.fn() } },
        EventFeedService, LiveAccessCache,
        { provide: PrismaService, useValue: prisma },
        { provide: ImageService, useValue: {} },
        { provide: ThumbnailService, useValue: {} },
        { provide: ArchiveCdnService, useValue: {} },
        { provide: RecordingService, useValue: {} },
        { provide: S3Service, useValue: {} },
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

  it('передаёт ID для обновления одной карточки и отклоняет невалидный фильтр', async () => {
    const list = jest.spyOn(app.get(EventFeedService), 'listBouts').mockResolvedValue({ items: [], nextCursor: null });
    const url = `${base}/v1/public/events/event/bouts?limit=1&boutId=`;
    expect((await fetch(url + 'bout-1')).status).toBe(200);
    expect(list).toHaveBeenCalledWith('event', expect.objectContaining({ limit: 1, boutId: 'bout-1' }), undefined);
    expect((await fetch(url + 'invalid/id')).status).toBe(400);
    expect(list).toHaveBeenCalledTimes(1);
    list.mockRestore();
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
