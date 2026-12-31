import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { CROP_FILTERS } from '../thumbnail/thumbnail.service';
import { BOUT_PREVIEW, boutPlaylist, boutRecordingPrefix } from './bout-recording-path';
import { fileByteSource, indexFmp4 } from './fmp4-index';
import { buildByteRangeVodPlaylist, DOWNLOAD_FILE, groupFragments } from './hls-vod';
import { RECORDINGS_ROOT } from './recording.service';
import { ClipPadding, recordingStartMs, RecordingSourceTime, recordingWindow, UWW_PADDING_MS } from './recording-timeline';

const run = promisify(execFile);
const RETRY_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 90_000;
const LEASE_MS = 5 * 60_000;
const RETENTION_MS = 48 * 60 * 60_000;
const jobInclude = {
  bout: { select: {
    eventId: true, venueId: true, startedAt: true, endedAt: true, winner: true, event: { select: { orgId: true } },
    // У импортированной пары мог быть ручной старт, а источник ковра мог уже измениться.
    scoreActions: {
      where: { kind: { in: ['snapshot', 'score'] }, undoneBy: null },
      select: { kind: true, source: true, createdAt: true },
    },
  } },
  broadcast: { include: {
    stream: { select: { orgId: true, slug: true, org: { select: { slug: true } } } },
    recordings: {
      where: { slotIndex: 1, status: 'ready' },
      select: { manifestPath: true, sourceTimeline: true, duration: true },
    },
  } },
} satisfies Prisma.BoutRecordingInclude;

type Job = Prisma.BoutRecordingGetPayload<{ include: typeof jobInclude }>;
type Window = NonNullable<ReturnType<typeof recordingWindow>>;

function isTimelineEntry(value: Prisma.JsonValue): value is RecordingSourceTime {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && typeof value.startMs === 'number' && Number.isFinite(value.startMs)
    && typeof value.durationSeconds === 'number' && Number.isFinite(value.durationSeconds) && value.durationSeconds > 0
    && typeof value.offsetSeconds === 'number' && Number.isFinite(value.offsetSeconds) && value.offsetSeconds >= 0;
}

@Injectable()
export class BoutRecordingService {
  private readonly logger = new Logger(BoutRecordingService.name);

  constructor(private readonly prisma: PrismaService, private readonly s3: S3Service) {}

  @Cron('*/10 * * * * *', { waitForCompletion: true })
  async processDue(): Promise<void> {
    const now = new Date();
    const jobs = await this.prisma.boutRecording.findMany({
      where: { nextAttemptAt: { lte: now }, manifestPath: null },
      orderBy: { nextAttemptAt: 'asc' },
      take: 8,
      include: jobInclude,
    });
    for (const job of jobs) await this.process(job);
  }

  private async process(job: Job): Promise<void> {
    const lease = new Date(Date.now() + LEASE_MS);
    const claimed = await this.prisma.boutRecording.updateMany({
      where: { id: job.id, nextAttemptAt: job.nextAttemptAt },
      data: { nextAttemptAt: lease },
    });
    if (!claimed.count) return;

    const start = job.startedAt.getTime();
    const end = job.endedAt?.getTime();
    const where = { id: job.id, nextAttemptAt: lease };
    let nextAttemptAt: Date | null = null;
    let manifestPath: string | null = null;
    let prefix: string | undefined;
    let dir: string | undefined;
    try {
      if (!end || end <= start || job.bout.startedAt?.getTime() !== start || job.bout.endedAt?.getTime() !== end
        || job.bout.event.orgId !== job.broadcast.stream.orgId || end + RETENTION_MS < Date.now()) return;

      nextAttemptAt = new Date(Date.now() + RETRY_MS);
      const source = await this.findSource(job, start, end);
      if (!source) {
        // У готового архива таймлайн уже не изменится.
        if (job.broadcast.recordings.length) nextAttemptAt = null;
        return;
      }

      dir = await mkdtemp(path.join(tmpdir(), 'bout-recording-'));
      const playlist = boutPlaylist(source.interruptedAtMs);
      const duration = await this.buildClip(source, dir, playlist, start);
      if (!duration) return;
      prefix = boutRecordingPrefix(job.bout.eventId, job.boutId, job.broadcastId) + randomUUID();
      const controller = new AbortController();
      const uploadTimer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
      try {
        await this.s3.uploadFiles(dir, [DOWNLOAD_FILE, playlist], prefix, controller);
      } finally {
        clearTimeout(uploadTimer);
      }
      await this.preview(dir, prefix, duration, job.quad).catch(() => {
        this.logger.warn(`Не удалось сохранить обложку схватки ${job.boutId}`);
      });
      manifestPath = `${prefix}/${playlist}`;
      nextAttemptAt = null;
    } catch (error) {
      this.logger.warn(`Запись схватки ${job.boutId}: ${error instanceof Error ? error.name : 'ошибка'}`);
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch((error) => this.logger.warn(error.message));
      const saved = await this.prisma.boutRecording.updateMany({ where, data: { nextAttemptAt, manifestPath } });
      if (prefix && (!saved.count || !manifestPath)) {
        await this.s3.deleteByPrefix(`${prefix}/`).catch(() => this.logger.warn(`Не очищена запись схватки ${job.boutId}`));
      }
    }
  }

  private async preview(dir: string, prefix: string, duration: number, quad: number | null) {
    const crop = quad ? CROP_FILTERS[`cam${quad}`] : null;
    const filters = [crop, 'scale=640:360:force_original_aspect_ratio=increase', 'crop=640:360'].filter(Boolean);
    const { stdout } = await run('ffmpeg', [
      '-nostdin', '-loglevel', 'error', '-ss', (duration / 2).toFixed(3), '-i', path.join(dir, DOWNLOAD_FILE),
      '-frames:v', '1', '-vf', filters.join(','), '-q:v', '5', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
    ], { encoding: 'buffer', timeout: 10_000, killSignal: 'SIGKILL' });
    if (stdout.length) {
      await this.s3.putObject(`${prefix}/${BOUT_PREVIEW}`, stdout, 'image/jpeg', AbortSignal.timeout(10_000));
    }
  }

  private async padding(job: Job, start: number, end: number): Promise<ClipPadding | undefined> {
    const { bout } = job;
    const actions = bout.scoreActions;
    if (!actions.some(a => a.source === 'uwwTiming' && a.createdAt.getTime() === start)) return;
    const neighbors = await this.prisma.bout.findMany({
      where: {
        eventId: bout.eventId, venueId: bout.venueId, event: { orgId: bout.event.orgId }, id: { not: job.boutId },
        OR: [
          { endedAt: { gt: new Date(start - UWW_PADDING_MS), lte: job.startedAt } },
          { startedAt: { gte: new Date(end), lt: new Date(end + UWW_PADDING_MS) } },
        ],
      },
      select: { startedAt: true, endedAt: true },
    });
    // У ручных «Лучших моментов» позиция в видео отсчитывается от старта схватки.
    let beforeMs = actions.some(a => a.kind === 'score') ? 0 : UWW_PADDING_MS;
    // Поздний итог из Arena может уточнить победителя уже после смены пары.
    let afterMs = bout.winner && !actions.some(a => a.source === 'change') ? UWW_PADDING_MS : 0;
    for (const { startedAt, endedAt } of neighbors) {
      if (endedAt && endedAt.getTime() <= start) beforeMs = Math.min(beforeMs, start - endedAt.getTime());
      if (startedAt && startedAt.getTime() >= end) afterMs = Math.min(afterMs, startedAt.getTime() - end);
    }
    return { beforeMs, afterMs };
  }

  private async findSource(job: Job, start: number, end: number): Promise<(Window & { input: string }) | undefined> {
    const { broadcast } = job;
    const padding = await this.padding(job, start, end);
    const archive = broadcast.recordings[0];
    if (archive?.manifestPath) {
      const timeline = archive.sourceTimeline;
      if (!Array.isArray(timeline) || !timeline.every(isTimelineEntry)) return;
      const window = recordingWindow(timeline, start, end, 'archive', padding);
      if (!window) return;
      const key = path.posix.join(path.posix.dirname(archive.manifestPath), DOWNLOAD_FILE);
      const input = await this.s3.getPresignedUrl(key, { internal: true });
      // У короткой автозаписи исходник иногда длиннее склейки на один GOP.
      // В БД длительность округлена до секунды. За пределами округления
      // сверяемся с самой видеодорожкой, иначе каждая попытка ждёт лишние кадры.
      if (archive.duration != null && window.offsetSeconds + window.durationSeconds > archive.duration + 0.5) {
        const { stdout } = await run('ffprobe', [
          '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration', '-of', 'csv=p=0', input,
        ], { timeout: 15_000 });
        const duration = Number(stdout.trim());
        if (!Number.isFinite(duration) || duration <= 0) throw new Error('Не удалось определить длину видео');
        const available = timeline.filter(s => s.offsetSeconds < duration).map(s => ({
          ...s, durationSeconds: Math.min(s.durationSeconds, duration - s.offsetSeconds),
        }));
        const clipped = recordingWindow(available, start, end, 'archive', padding);
        return clipped && { ...clipped, input };
      }
      return { ...window, input };
    }
    if (broadcast.endedAt) return;

    const { stream } = broadcast;
    const dir = path.join(RECORDINGS_ROOT, 'live', stream.org.slug, stream.slug);
    const names = await readdir(dir).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    // MediaMTX округляет имя вниз до секунды. Оставляем секунду на
    // доставку publish уже после округления часов API к той же точности.
    const broadcastSecond = Math.floor(broadcast.startedAt.getTime() / 1000) * 1000;
    const candidate = names.sort().reverse().find((name) => {
      const time = recordingStartMs(name);
      return time !== undefined && time <= start && time >= broadcastSecond - 1000;
    });
    if (!candidate) return;
    const startMs = recordingStartMs(candidate)!;
    if (startMs <= broadcast.startedAt.getTime()) {
      // При быстром переподключении файл мог остаться от предыдущего
      // эфира. Если по часам их не различить, ждём архив именно этого эфира.
      const other = await this.prisma.broadcast.findFirst({
        where: {
          streamId: broadcast.streamId, id: { not: broadcast.id },
          OR: [{ endedAt: null }, { endedAt: { gte: new Date(startMs) } }],
        },
        select: { id: true },
      });
      if (other) return;
    }
    const input = path.join(dir, candidate);
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', input,
    ], { timeout: 15_000 });
    const window = recordingWindow([{
      startMs, durationSeconds: Number(stdout.trim()), offsetSeconds: 0,
    }], start, end, 'live', padding);
    if (window) return { ...window, input };
  }

  private async firstKeyframe({ input, offsetSeconds, boutOffsetSeconds }: Window & { input: string }) {
    if (boutOffsetSeconds === undefined || offsetSeconds === 0) return;
    // При -c copy можно начать только с ключевого кадра. Ищем его в запасе
    // до свистка, чтобы первая атака не пропала даже на длинном GOP.
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${offsetSeconds}%${boutOffsetSeconds + 0.001}`,
      '-show_entries', 'packet=dts_time,flags', '-of', 'csv=p=0', input,
    ], { timeout: 15_000 });
    for (const packet of stdout.split('\n')) {
      const [dts, flags] = packet.split(',');
      const at = Number(dts);
      if (flags?.includes('K') && at >= offsetSeconds && at <= boutOffsetSeconds) return Math.floor(at * 1000) / 1000;
    }
  }

  private async buildClip(source: Window & { input: string }, dir: string, playlist: string, startMs: number) {
    const file = path.join(dir, DOWNLOAD_FILE);
    const keyframe = await this.firstKeyframe(source);
    const offset = keyframe ?? source.offsetSeconds;
    const durationSeconds = source.durationSeconds - (offset - source.offsetSeconds);
    // У склейки на самой границе уже лежит ключевой кадр после обрыва.
    // Оставляем 1 мс на округление -ss и пересчёт времени в шкалу дорожки.
    const length = source.interruptedAtMs === undefined
      ? durationSeconds
      : (Math.floor(durationSeconds * 1000) - 1) / 1000;
    if (length <= 0) return;
    await run('ffmpeg', [
      '-nostdin', '-nostats', '-loglevel', 'error',
      '-ss', offset.toFixed(3), '-i', source.input,
      // При копировании входной -ss ищет предыдущий ключевой кадр. Отсекаем кадры до начала запаса.
      ...(keyframe !== undefined ? ['-ss', '0'] : []),
      '-t', length.toFixed(3),
      '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      file,
    ], { timeout: 90_000, killSignal: 'SIGKILL' });
    const bytes = await fileByteSource(file);
    try {
      const index = await indexFmp4(bytes);
      const chunks = groupFragments(index.fragments);
      const duration = chunks.reduce((seconds, chunk) => seconds + chunk.duration, 0);
      if (duration <= 0 || duration < durationSeconds - 0.5) return;
      // Нулевой кадр VOD может предшествовать запуску часов. Без точного ключевого
      // кадра входной -ss при копировании сохраняет ещё и начало предыдущего GOP.
      const before = (source.boutOffsetSeconds ?? source.offsetSeconds) - offset;
      const extra = keyframe == null && offset > 0 ? Math.max(0, duration - length) : 0;
      const videoStartMs = startMs - Math.round((before + extra) * 1000);
      await writeFile(path.join(dir, playlist), buildByteRangeVodPlaylist(DOWNLOAD_FILE, index.initLength, chunks, videoStartMs));
      return duration;
    } finally {
      await bytes.close();
    }
  }
}
