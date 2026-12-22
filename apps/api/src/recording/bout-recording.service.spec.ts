import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaService } from '../prisma/prisma.service';
import type { S3Service } from '../storage/s3.service';
import { BoutRecordingService } from './bout-recording.service';
import { makeFmp4 } from './fmp4.fixture-spec';

jest.mock('node:child_process', () => ({ ...jest.requireActual('node:child_process'), execFile: jest.fn() }));
jest.mock('node:fs/promises', () => ({ ...jest.requireActual('node:fs/promises'), readdir: jest.fn() }));

describe('нарезка схватки из текущего эфира', () => {
  const segment = '2026-12-10_10-00-00.mp4';
  const base = Date.parse('2026-12-10T10:00:00Z');
  const times = { startedAt: new Date(base + 30_000), endedAt: new Date(base + 40_000) };
  const job = {
    id: 'job', boutId: 'bout', broadcastId: 'live', nextAttemptAt: times.endedAt, ...times,
    bout: { ...times, eventId: 'event', event: { orgId: 'club' } },
    broadcast: {
      id: 'live', streamId: 'mat', startedAt: new Date(base + 1050), endedAt: null, recordings: [],
      stream: { orgId: 'club', slug: 'mat', org: { slug: 'club' } },
    },
  };
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findFirst = jest.fn();
  const prisma = {
    boutRecording: { findMany: jest.fn().mockResolvedValue([job]), updateMany },
    broadcast: { findFirst },
  };
  const uploadFiles = jest.fn();
  const getPresignedUrl = jest.fn().mockResolvedValue('https://storage.example.test/archive');
  const service = new BoutRecordingService(
    prisma as unknown as PrismaService, { uploadFiles, getPresignedUrl } as unknown as S3Service,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(base + 60_000);
    findFirst.mockResolvedValue(null);
    (readdir as jest.Mock).mockResolvedValue([segment]);
    (execFile as unknown as jest.Mock).mockImplementation((cmd, args, _options, done) => {
      if (cmd === 'ffprobe') return done(null, { stdout: '57.000' });
      void writeFile(args[args.length - 1], makeFmp4(5)).then(() => done(null), done);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('использует файл с округлённым временем, если publish пришёл в следующую секунду', async () => {
    uploadFiles.mockImplementationOnce((dir: string) => readFile(join(dir, 'vod.m3u8'), 'utf8'));
    await service.processDue();
    expect(execFile).toHaveBeenCalledWith('ffmpeg', expect.arrayContaining([
      '-ss', '30.000', '-t', '10.000', '-c', 'copy', `/recordings/live/club/mat/${segment}`,
    ]), expect.anything(), expect.anything());
    expect(uploadFiles).toHaveBeenCalledTimes(1);
    expect(await uploadFiles.mock.results[0].value).toContain('#EXT-X-BYTERANGE:');
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: null, manifestPath: `${uploadFiles.mock.calls[0][2]}/vod.m3u8` },
    }));
  });

  it.each([0, 1050])('ждёт архив при пересечении с другим эфиром потока (задержка %i мс)', async (delay) => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([{
      ...job, broadcast: { ...job.broadcast, startedAt: new Date(base + delay) },
    }]);
    findFirst.mockResolvedValue({ id: 'previous' });
    await service.processDue();
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        streamId: 'mat', id: { not: 'live' },
        OR: [{ endedAt: null }, { endedAt: { gte: new Date(base) } }],
      },
    }));
    expect(execFile).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: expect.any(Date), manifestPath: null },
    }));
  });

  it('игнорирует сегменты до допуска и после старта схватки', async () => {
    (readdir as jest.Mock).mockResolvedValueOnce(['2026-12-10_09-59-59.mp4', '2026-12-10_10-00-31.mp4']);
    await service.processDue();
    expect(execFile).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: expect.any(Date), manifestPath: null },
    }));
  });

  it('ждёт дописанного конца схватки', async () => {
    (execFile as unknown as jest.Mock).mockImplementationOnce((_cmd, _args, _options, done) => {
      done(null, { stdout: '39.999' });
    });
    await service.processDue();
    expect(execFile).toHaveBeenCalledTimes(1);
    expect(uploadFiles).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: expect.any(Date), manifestPath: null },
    }));
  });

  it('публикует начало из готового архива и не округляет границу вверх до ключевого кадра следующего источника', async () => {
    const sourceTimeline = [
      { startMs: base, offsetSeconds: 0, durationSeconds: 36.466667 },
      { startMs: base + 39_000, offsetSeconds: 36.466667, durationSeconds: 20 },
    ];
    prisma.boutRecording.findMany.mockResolvedValueOnce([{
      ...job,
      broadcast: {
        ...job.broadcast, endedAt: new Date(base + 60_000),
        recordings: [{ manifestPath: 'archive/club/mat/live/master.m3u8', sourceTimeline }],
      },
    }]);
    const playlist = `partial-${base + 36_466}.m3u8`;
    uploadFiles.mockImplementationOnce((dir: string) => readFile(join(dir, playlist), 'utf8'));
    await service.processDue();
    expect(getPresignedUrl).toHaveBeenCalledWith('archive/club/mat/live/download.mp4', { internal: true });
    expect(execFile).toHaveBeenCalledWith('ffmpeg', expect.arrayContaining([
      '-ss', '30.000', '-t', '6.465', '-c', 'copy', 'https://storage.example.test/archive',
    ]), expect.anything(), expect.anything());
    expect(uploadFiles).toHaveBeenCalledTimes(1);
    expect(uploadFiles.mock.calls[0][1]).toEqual(['download.mp4', playlist]);
    expect(await uploadFiles.mock.results[0].value).toContain('#EXT-X-ENDLIST');
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: null, manifestPath: `${uploadFiles.mock.calls[0][2]}/${playlist}` },
    }));
  });

  it('проверяет длину видео, если таймлайн исходника длиннее готового MP4, и не зацикливает нарезку', async () => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([{
      ...job,
      broadcast: {
        ...job.broadcast, endedAt: new Date(base + 45_000),
        recordings: [{
          manifestPath: 'archive/club/mat/live/master.m3u8', duration: 35,
          sourceTimeline: [{ startMs: base, offsetSeconds: 0, durationSeconds: 37.001 }],
        }],
      },
    }]);
    (execFile as unknown as jest.Mock).mockImplementationOnce((_cmd, _args, _options, done) => {
      done(null, { stdout: '35.184' });
    });
    await service.processDue();
    expect(execFile).toHaveBeenCalledWith('ffprobe', expect.arrayContaining([
      '-select_streams', 'v:0', 'stream=duration', 'https://storage.example.test/archive',
    ]), expect.anything(), expect.anything());
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: null, manifestPath: expect.stringContaining(`/partial-${base + 35_184}.m3u8`) },
    }));
  });
});
