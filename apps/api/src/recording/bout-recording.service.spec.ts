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
    bout: { ...times, eventId: 'event', venueId: 'mat', event: { orgId: 'club' }, scoreActions: [] },
    broadcast: {
      id: 'live', streamId: 'mat', startedAt: new Date(base + 1050), endedAt: null, recordings: [],
      stream: { orgId: 'club', slug: 'mat', org: { slug: 'club' } },
    },
  };
  const uww = {
    ...job,
    bout: {
      ...job.bout, winner: 'red',
      scoreActions: [{ kind: 'snapshot', source: 'uwwTiming', createdAt: times.startedAt }],
    },
  };
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findFirst = jest.fn();
  const prisma = {
    boutRecording: { findMany: jest.fn().mockResolvedValue([job]), updateMany },
    bout: { findMany: jest.fn().mockResolvedValue([]) },
    broadcast: { findFirst },
  };
  const uploadFiles = jest.fn();
  const putObject = jest.fn();
  const deleteByPrefix = jest.fn();
  const getPresignedUrl = jest.fn().mockResolvedValue('https://storage.example.test/archive');
  const service = new BoutRecordingService(
    prisma as unknown as PrismaService,
    { uploadFiles, putObject, getPresignedUrl, deleteByPrefix } as unknown as S3Service,
  );

  function clipTimes() {
    const [, args] = (execFile as unknown as jest.Mock).mock.calls.find(([cmd]) => cmd === 'ffmpeg');
    return { start: args[args.indexOf('-ss') + 1], duration: args[args.indexOf('-t') + 1] };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(base + 60_000);
    findFirst.mockResolvedValue(null);
    (readdir as jest.Mock).mockResolvedValue([segment]);
    (execFile as unknown as jest.Mock).mockImplementation((cmd, args, _options, done) => {
      if (cmd === 'ffprobe' && args.includes('-read_intervals')) {
        const from = args[args.indexOf('-read_intervals') + 1].split('%')[0];
        return done(null, { stdout: from + ',K__\n' });
      }
      if (cmd === 'ffprobe') return done(null, { stdout: '57.000' });
      if (args.includes('image2pipe')) return done(null, { stdout: Buffer.from('кадр') });
      const seconds = Number(args[args.indexOf('-t') + 1]);
      void writeFile(args[args.length - 1], makeFmp4(Math.ceil(seconds / 2))).then(() => done(null), done);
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

  it('сохраняет обложку из середины клипа с исходной четвертью ковра', async () => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([{ ...job, quad: 4 }]);
    await service.processDue();
    const [dir, , prefix] = uploadFiles.mock.calls[0];
    expect(execFile).toHaveBeenCalledWith('ffmpeg', expect.arrayContaining([
      '-ss', '5.000', '-i', join(dir, 'download.mp4'), expect.stringContaining('crop=iw/2:ih/2:iw/2:ih/2'),
    ]), expect.anything(), expect.anything());
    expect(putObject).toHaveBeenCalledWith(
      `${prefix}/preview.jpg`, Buffer.from('кадр'), 'image/jpeg', expect.any(AbortSignal),
    );
  });

  it('оставляет готовое видео доступным при сбое загрузки обложки', async () => {
    putObject.mockRejectedValueOnce(new Error('Нет связи'));
    deleteByPrefix.mockResolvedValue(undefined);
    await service.processDue();
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { nextAttemptAt: null, manifestPath: `${uploadFiles.mock.calls[0][2]}/vod.m3u8` },
    }));
    expect(deleteByPrefix).not.toHaveBeenCalled();
  });

  it('для старта UWWTiming оставляет по десять секунд до запуска часов и после победы', async () => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([uww]);
    uploadFiles.mockImplementationOnce((dir: string) => readFile(join(dir, 'vod.m3u8'), 'utf8'));
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '20.000', duration: '30.000' });
    expect(await uploadFiles.mock.results[0].value).toContain('#EXT-X-PROGRAM-DATE-TIME:2026-12-10T10:00:20.000Z\n#EXTINF:');
    expect(uploadFiles).toHaveBeenCalledTimes(1);
  });

  it('начинает клип архива с первого ключевого кадра в запасе, сохраняя конец записи', async () => {
    uploadFiles.mockImplementationOnce((dir: string) => readFile(join(dir, 'vod.m3u8'), 'utf8'));
    prisma.boutRecording.findMany.mockResolvedValueOnce([{
      ...uww,
      broadcast: {
        ...job.broadcast, endedAt: new Date(base + 60_000),
        recordings: [{ manifestPath: 'archive/master.m3u8', sourceTimeline: [
          { startMs: base, offsetSeconds: 0, durationSeconds: 60 },
        ] }],
      },
    }]);
    (execFile as unknown as jest.Mock).mockImplementationOnce((_cmd, _args, _options, done) => {
      done(null, { stdout: '18.800000,K__\n20.000000,___\n20.800000,K__\n22.800000,K__\n' });
    });
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '20.800', duration: '29.200' });
    expect(await uploadFiles.mock.results[0].value).toContain('#EXT-X-PROGRAM-DATE-TIME:2026-12-10T10:00:20.800Z');
    expect(uploadFiles).toHaveBeenCalledTimes(1);
  });

  it('ограничивает запас концом прошлой и началом следующей схватки на этом ковре', async () => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([uww]);
    prisma.bout.findMany.mockResolvedValueOnce([
      { startedAt: new Date(base), endedAt: new Date(base + 28_000) },
      { startedAt: new Date(base + 43_000), endedAt: null },
    ]);
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '28.000', duration: '15.000' });
  });

  it('при завершении сменой пары не добавляет видео новой пары', async () => {
    prisma.boutRecording.findMany.mockResolvedValueOnce([{ ...uww, bout: { ...uww.bout, winner: null } }]);
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '20.000', duration: '20.000' });
  });

  it('не продлевает запись за смену пары после позднего подтверждения победителя в Arena', async () => {
    const scoreActions = [...uww.bout.scoreActions, { kind: 'snapshot', source: 'change', createdAt: times.endedAt }];
    prisma.boutRecording.findMany.mockResolvedValueOnce([{ ...uww, bout: { ...uww.bout, scoreActions } }]);
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '20.000', duration: '20.000' });
  });

  it('после перехода к ручному вводу не сдвигает лучшие моменты относительно старта', async () => {
    const manual = { kind: 'score', source: 'studio', createdAt: new Date(base + 35_000) };
    const scoreActions = [...uww.bout.scoreActions, manual];
    prisma.boutRecording.findMany.mockResolvedValueOnce([{ ...uww, bout: { ...uww.bout, scoreActions } }]);
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '30.000', duration: '20.000' });
  });

  it('сохраняет границы ручного старта, даже если позже пришли данные UWWTiming', async () => {
    const scoreActions = [{ kind: 'snapshot', source: 'uwwTiming', createdAt: new Date(base + 32_000) }];
    prisma.boutRecording.findMany.mockResolvedValueOnce([{ ...uww, bout: { ...uww.bout, scoreActions } }]);
    await service.processDue();
    expect(clipTimes()).toEqual({ start: '30.000', duration: '10.000' });
    expect(prisma.bout.findMany).not.toHaveBeenCalled();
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
