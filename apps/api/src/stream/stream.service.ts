import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { RecordingService } from '../recording/recording.service';
import { toRecordingSummary } from '../recording/recording-summary';
import { LiveAccessCache } from '../recording/live-access-cache';
import { StatsService } from '../stats/stats.service';
import { StreamStatsSnapshot } from '../stats/stats.types';
import { ChatService } from '../chat/chat.service';
import { ChatGateway } from '../chat/chat.gateway';
import { ImageService } from '../storage/image.service';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { SeoPingService } from '../seo/seo-ping.service';
import { newPreviewKey } from './stream-access';
import { handleMissingStream, managedStreamFilter } from './stream-management';
import { randomBytes } from 'crypto';

const VALID_PREVIEW_MODES = ['multicam', 'cam1', 'cam2', 'cam3', 'cam4'];

/** Свежие эфиры сверка не трогает: publish мог опередить выставление ready. */
const GRACE_MS = 3 * 60_000;
const GLUE_TIMEOUT_MINUTES = parseInt(process.env.RECORDING_GLUE_TIMEOUT_MINUTES ?? '60', 10);

const STREAM_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STREAM_SLUG_MAX_LEN = 32;

/**
 * Слаги, которые конфликтуют с frontend-маршрутами Next.js
 * (`/watch/<orgSlug>/<streamSlug>` vs static `/watch/<orgSlug>/archive`),
 * либо c backend-namespacing'ом (`/api`, `/hls/live/...`). Создание Stream'а
 * с таким slug запретило бы Next.js разрешить путь до dynamic-роута.
 */
const RESERVED_STREAM_SLUGS = new Set([
  'archive',
  'streams',
  'admin',
  'api',
  'hls',
  'live',
  'login',
  'dashboard',
  'organizations',
  'event',
  'events',
  '_next',
  'public',
  'static',
]);

/**
 * Валидация slug для Stream'а (POST /v1/org/streams).
 *
 * Правила:
 *   - длина 1..32
 *   - lowercase letters/digits, разделитель `-` (но не в начале/конце и без двойных)
 *   - пустой slug запрещён.
 *   - slug не из {@link RESERVED_STREAM_SLUGS} — иначе frontend/backend
 *     не сможет резолвить путь до dynamic-роута Stream'а.
 *   - чисто-числовой slug запрещён — во избежание неоднозначных числовых
 *     сегментов в путях (`live/<org>/<n>`) и URL'ах.
 *
 * Кидает BadRequestException при невалидном вводе; иначе возвращает trimmed slug.
 */
export function validateStreamSlug(input: unknown): string {
  if (typeof input !== 'string') {
    throw new BadRequestException('slug is required and must be a string');
  }
  const slug = input.trim();
  if (slug === '') {
    throw new BadRequestException('slug must not be empty');
  }
  if (slug.length > STREAM_SLUG_MAX_LEN) {
    throw new BadRequestException(`slug too long (max ${STREAM_SLUG_MAX_LEN} chars)`);
  }
  if (!STREAM_SLUG_REGEX.test(slug)) {
    throw new BadRequestException(
      'slug must be lowercase alphanumeric with single dashes (e.g. "main", "cam-2")',
    );
  }
  if (RESERVED_STREAM_SLUGS.has(slug)) {
    throw new BadRequestException(
      `slug '${slug}' is reserved (conflicts with frontend/backend routes)`,
    );
  }
  if (/^\d+$/.test(slug)) {
    throw new BadRequestException('slug must not be purely numeric');
  }
  return slug;
}

export interface CreateStreamInput {
  slug: string;
  name?: string;
  description?: string;
}

export interface RecordingPatch {
  enabled?: boolean;
  mode?: 'auto' | 'manual';
  /** Состояние в момент выбора действия. При повторном обрыве id эфира тот же. */
  expected?: { broadcastId: string | null; pausedAt: string | null };
}

export interface UpdateStreamConfigInput {
  name?: string;
  description?: string;
  isPublic?: boolean;
  previewMode?: string;
  feedMode?: 'single' | 'composite';
}

/**
 * Поля, возвращаемые в DTO Stream'а. ingestKey — только при reveal=true.
 */
const STREAM_DTO_FIELDS = {
  id: true,
  slug: true,
  name: true,
  description: true,
  isPublic: true,
  previewKey: true,
  previewMode: true,
  feedMode: true,
  previewImagePath: true,
  isLive: true,
  ingestKeyCreatedAt: true,
  currentBroadcastId: true,
  createdAt: true,
  recordingEnabled: true,
  recordingMode: true,
} as const;

/**
 * Путь MediaMTX для Stream'а.
 * Default Stream (slug='') → 'live/<orgSlug>' — сохраняет совместимость с существующими vMix-конфигами.
 * Non-default → 'live/<orgSlug>/<streamSlug>'.
 */
function mediamtxPathForStream(orgSlug: string, streamSlug: string): string {
  return streamSlug === '' ? orgSlug : `${orgSlug}/${streamSlug}`;
}

/**
 * Результат парсинга MediaMTX-path в Stream.
 * Возвращается из {@link StreamService.resolvePathToStream}.
 */
export interface ResolvedPath {
  /** Stream из базы (полный row из `prisma.stream.findFirst`). */
  stream: {
    id: string;
    orgId: string;
    slug: string;
    [k: string]: unknown;
  };
}

@Injectable()
export class StreamService {
  private readonly logger = new Logger(StreamService.name);

  // Возобновление эфира и финализация его паузы исключают друг друга.
  private readonly streamLocks = new Map<string, Promise<unknown>>();

  /**
   * Stream'ы, которых не нашлось в MediaMTX на прошлом проходе сверки.
   * Закрываем только со второго промаха — см. {@link reconcileLiveState}.
   */
  private readonly missedOnce = new Set<string>();

  constructor(
    private prisma: PrismaService,
    private mediamtx: MediamtxService,
    private recording: RecordingService,
    private chatService: ChatService,
    private images: ImageService,
    private stats: StatsService,
    private chatGateway: ChatGateway,
    private seoPing: SeoPingService,
    private liveAccess: LiveAccessCache,
    private eventLifecycle: EventLifecycleService,
  ) {}

  /**
   * Живая статистика эфира Stream'а (tenant-scoped). Cross-tenant → 404.
   * Путь MediaMTX выводим из орги и слага — тот же, что при создании пути.
   */
  async getStatsForOrg(orgId: string, streamId: string): Promise<StreamStatsSnapshot> {
    const stream = await this.loadForOrg(orgId, streamId);
    const basePath = mediamtxPathForStream(stream.org.slug, stream.slug);
    return this.stats.getSnapshot(`live/${basePath}`, this.chatGateway.getViewers(stream.id));
  }

  /**
   * Сверка состояния эфиров с MediaMTX.
   *
   * БД знает про эфир только то, что ей сообщил вебхук, а вебхук может не
   * дойти: api лежал в момент unpublish (в том числе из-за выкатки), сеть
   * моргнула, mediamtx перезапустили. Тогда Stream навсегда остаётся
   * `isLive: true`, Broadcast — открытым, и на сайте висит эфир, которого нет.
   * Ровно так завис `a/b` — три недели онлайном без единого зрителя и байта.
   *
   * Раз в две минуты спрашиваем MediaMTX, кто реально публикует, и закрываем
   * то, чего там нет. Работает и после рестарта api: состояние берётся не из
   * памяти процесса, а из БД и control-API.
   */
  @Cron('*/2 * * * *')
  async reconcileLiveState(): Promise<void> {
    // Порядок важен: БД читаем ПЕРВОЙ. Стрим, вышедший в эфир между двумя
    // запросами, при обратном порядке попал бы в выборку `marked`, но не в
    // снимок `ready` — и мы закрыли бы живой эфир.
    const marked = await this.prisma.stream.findMany({
      where: { isLive: true },
      select: {
        id: true,
        slug: true,
        currentBroadcastId: true,
        org: { select: { slug: true } },
      },
    });
    // Раннего выхода при пустом `marked` тут нет намеренно: обратная проверка
    // ниже («публикуется, а в БД оффлайн») полезнее всего именно тогда, когда
    // БД считает, что эфиров нет вообще.

    let ready: Set<string>;
    try {
      ready = await this.mediamtx.listReadyPaths();
    } catch (e: any) {
      // MediaMTX недоступен — молчим. Пустой ответ здесь неотличим от «все
      // отключились», и мы бы закрыли все живые эфиры разом.
      this.logger.warn(`reconcileLiveState: MediaMTX недоступен, пропускаем (${e?.message ?? e})`);
      return;
    }

    for (const stream of marked) {
      const path = mediamtxPathForStream(stream.org.slug, stream.slug);
      if (ready.has(path)) {
        this.missedOnce.delete(stream.id);
        continue;
      }

      // Отсечка на гонку: publish уже создал Broadcast, а ready ещё не
      // выставлен. Свежие эфиры не трогаем — на следующем проходе разберёмся.
      if (stream.currentBroadcastId) {
        const b = await this.prisma.broadcast.findUnique({
          where: { id: stream.currentBroadcastId },
          select: { startedAt: true },
        });
        if (b && Date.now() - b.startedAt.getTime() < GRACE_MS) continue;
      }

      // Отсечки по startedAt мало: при возобновлении склейки (manual + запись)
      // Broadcast продолжается старый, и startedAt остаётся давним. Поэтому
      // закрываем только после ДВУХ промахов подряд — одиночная гонка с
      // publish не переживёт следующего прохода.
      if (!this.missedOnce.has(stream.id)) {
        this.missedOnce.add(stream.id);
        continue;
      }

      this.logger.warn(
        `reconcileLiveState: ${path} числится в эфире, но не публикуется — закрываем`,
      );
      this.missedOnce.delete(stream.id);
      try {
        await this.withStreamLock(stream.id, () => this.endBroadcast(stream.id));
      } catch (e: any) {
        this.logger.error(`reconcileLiveState: не удалось закрыть ${path}: ${e?.message ?? e}`);
      }
    }

    // Обратный перекос: публикация идёт, а в БД оффлайн. Сами не открываем —
    // startBroadcast включает запись и шлёт события зрителям, а причина тут
    // всегда нештатная. Достаточно, чтобы это было видно в логах.
    for (const path of ready) {
      if (!marked.some((s) => mediamtxPathForStream(s.org.slug, s.slug) === path)) {
        this.logger.warn(`reconcileLiveState: ${path} публикуется, но в БД оффлайн`);
      }
    }
  }

  /** MediaMTX запрашивает восстановление путей перед открытием входных портов в k3s. */
  async restoreMediaPaths(): Promise<void> {
    const streams = await this.prisma.stream.findMany({
      select: {
        slug: true, ingestKey: true, recordingEnabled: true,
        org: { select: { slug: true } },
      },
    });
    for (const stream of streams) {
      await this.mediamtx.ensureStreamPath(stream.org.slug, stream.slug, stream.ingestKey, stream.recordingEnabled);
    }
  }

  async getStreamWithOrg(streamId: string, scope?: ReturnType<typeof managedStreamFilter>) {
    const stream = await this.prisma.stream.findUnique({
      where: { id: streamId, ...scope },
      include: { org: { select: { slug: true } } },
    });
    if (!stream) throw new NotFoundException('Stream not found');
    return stream;
  }

  async rotateKey(streamId: string, scope?: ReturnType<typeof managedStreamFilter>) {
    const stream = await this.getStreamWithOrg(streamId, scope);
    const ingestKey = randomBytes(18).toString('base64url');
    const updated = await this.prisma.stream.update({
      where: { id: streamId, ...scope },
      data: { ingestKey, ingestKeyCreatedAt: new Date() },
      select: { id: true, slug: true, ingestKey: true, ingestKeyCreatedAt: true },
    }).catch(handleMissingStream);
    await this.mediamtx.replaceStreamPaths(stream.org.slug, stream.slug, ingestKey, stream.recordingEnabled);
    return updated;
  }

  async startBroadcast(streamId: string) {
    const stream = await this.prisma.stream.findUnique({
      where: { id: streamId },
      select: { id: true, name: true, description: true, isLive: true, currentBroadcastId: true },
    });
    if (!stream) throw new NotFoundException('Stream not found');
    if (stream.isLive) return { alreadyLive: true };

    // Возобновление склеиваемой записи (manual): открытый Broadcast в паузе →
    // продолжаем его, а не создаём новый. endedAt=null проверяем отдельно —
    // указатель может протухнуть, если cron финализировал паузу между
    // unpublish и повторным publish.
    if (stream.currentBroadcastId) {
      const open = await this.prisma.broadcast.findFirst({
        where: { id: stream.currentBroadcastId, endedAt: null },
        select: { id: true },
      });
      if (open) {
        await this.prisma.broadcast.update({ where: { id: open.id }, data: { pausedAt: null } });
        await this.prisma.stream.update({ where: { id: streamId }, data: { isLive: true } });
        return { ok: true, broadcastId: open.id, resumed: true };
      }
      // Протухший указатель — чистим и создаём новый Broadcast ниже.
      await this.prisma.stream.update({ where: { id: streamId }, data: { currentBroadcastId: null } });
    }

    const broadcast = await this.prisma.broadcast.create({
      data: {
        streamId,
        title: stream.name || 'Трансляция',
        description: stream.description ?? undefined,
        startedAt: new Date(),
      },
    });

    await this.prisma.stream.update({
      where: { id: streamId },
      data: { isLive: true, currentBroadcastId: broadcast.id },
    });

    return { ok: true, broadcastId: broadcast.id };
  }

  /**
   * Unpublish / явный stop. Поведение зависит от режима записи:
   *  - manual + запись включена → склеиваемая ПАУЗА: зритель видит оффлайн
   *    (isLive=false), Broadcast остаётся открытым (pausedAt=now) — следующий
   *    publish продолжит его, сегменты лягут в ту же папку. Финализация —
   *    по выключению REC (setRecording) или cron-таймауту (finalizeStaleGlue).
   *  - auto → закрыть + финализировать + выключить запись (REC гаснет вместе
   *    с эфиром; следующий publish включит снова через ensureAutoRecording).
   *  - manual + запись выключена → закрыть + финализировать: если в течение
   *    сессии запись включалась, сегменты будут собраны; если нет —
   *    onStreamEnded не найдёт файлов и Recording не создаст (корректно).
   */
  async endBroadcast(streamId: string) {
    const stream = await this.prisma.stream.findUnique({
      where: { id: streamId },
      select: {
        id: true, slug: true,
        isLive: true, currentBroadcastId: true,
        recordingEnabled: true, recordingMode: true,
        org: { select: { slug: true } },
      },
    });
    if (!stream || !stream.isLive || !stream.currentBroadcastId) return { alreadyOff: true };

    const broadcastId = stream.currentBroadcastId;

    if (stream.recordingMode === 'manual' && stream.recordingEnabled) {
      await this.prisma.broadcast.update({ where: { id: broadcastId }, data: { pausedAt: new Date() } });
      await this.prisma.stream.update({ where: { id: streamId }, data: { isLive: false } });
      return { paused: true };
    }

    await this.prisma.broadcast.update({
      where: { id: broadcastId },
      data: { endedAt: new Date(), pausedAt: null },
    });
    await this.prisma.stream.update({
      where: { id: streamId },
      data: { isLive: false, currentBroadcastId: null },
    });

    if (stream.recordingMode === 'auto' && stream.recordingEnabled) {
      try {
        await this.mediamtx.setStreamRecording(stream.org.slug, stream.slug, false);
        await this.prisma.stream.update({ where: { id: streamId }, data: { recordingEnabled: false } });
      } catch (e: any) {
        this.logger.warn(`auto recording off failed for ${streamId}: ${e?.message ?? e}`);
      }
    }

    const basePath = mediamtxPathForStream(stream.org.slug, stream.slug);
    this.recording.onStreamEnded(broadcastId, basePath).catch((err) =>
      this.logger.error(`recording onStreamEnded failed for broadcast ${broadcastId}: ${err?.message ?? err}`),
    );

    return { ok: true };
  }

  @Cron('*/5 * * * *')
  async finalizeStaleGlue(): Promise<void> {
    const cutoff = new Date(Date.now() - GLUE_TIMEOUT_MINUTES * 60_000);
    const stale = await this.prisma.broadcast.findMany({
      where: { endedAt: null, pausedAt: { not: null, lt: cutoff } },
      select: { id: true, streamId: true },
    });
    for (const { id, streamId } of stale) {
      await this.finalizeStaleBroadcast(streamId, id, cutoff);
    }
  }

  private async finalizeStaleBroadcast(streamId: string, id: string, cutoff: Date): Promise<void> {
    await this.withStreamLock(streamId, async () => {
      // За время ожидания publish мог продолжить эфир, а unpublish — начать новую паузу.
      const stream = await this.prisma.stream.findUnique({
        where: { id: streamId },
        select: {
          id: true, orgId: true, slug: true, isLive: true, currentBroadcastId: true,
          org: { select: { slug: true } },
        },
      });
      if (!stream || stream.isLive || stream.currentBroadcastId !== id) return;
      const broadcast = await this.prisma.broadcast.findFirst({
        where: { id, streamId, endedAt: null, pausedAt: { lt: cutoff } },
        select: { id: true, pausedAt: true },
      });
      if (!broadcast?.pausedAt) return;
      await this.saveRecording(stream, {}, broadcast);
    });
  }

  /**
   * Проверка ingestKey для RTMP publish-auth (SRT идёт через passphrase в самом транспорте).
   */
  async verifyIngestKey(orgSlug: string, streamSlug: string, key: string): Promise<boolean> {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug } },
      select: { ingestKey: true, org: { select: { isActive: true } } },
    });
    if (!stream || !stream.org.isActive) return false;
    return stream.ingestKey === key;
  }

  /**
   * Парсит MediaMTX-path и возвращает Stream.
   *
   * Поддерживаемые форматы:
   * ```
   *   live/<orgSlug>                → default Stream
   *   live/<orgSlug>/<streamSlug>   → named Stream
   * ```
   *
   * Возвращает `null` если путь не валиден или Stream не найден.
   */
  async resolvePathToStream(path: string): Promise<ResolvedPath | null> {
    const m = path.match(/^live\/(.+)$/);
    if (!m) return null;
    const segments = m[1].split('/').filter((s) => s.length > 0);
    if (segments.length === 0) return null;
    const orgSlug = segments[0];
    const streamSlug = segments.slice(1).join('/'); // '' = default
    const stream = await this.findStream(orgSlug, streamSlug);
    return stream ? { stream } : null;
  }

  /**
   * MediaMTX webhook `publish` / `unpublish`.
   *
   * publish → ensureAutoRecording + startBroadcast (идемпотентен через isLive guard).
   * unpublish → endBroadcast (идемпотентен через alreadyOff guard).
   *
   * Per-stream mutex гарантирует последовательную обработку concurrent webhook'ов.
   */
  async handleWebhook(path: string, action: 'publish' | 'unpublish') {
    const resolved = await this.resolvePathToStream(path);
    if (!resolved) { this.logger.warn(`Webhook ${action}: unable to resolve path "${path}"`); return; }
    const { id: streamId, orgId } = resolved.stream;
    await this.withStreamLock(streamId, () => this.handleWebhookInternal(streamId, orgId, action))
      .catch((e) => this.logger.error(`webhook handler ${streamId} (${action}): ${e?.message ?? e}`));
  }

  private async withStreamLock<T>(streamId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.streamLocks.get(streamId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    this.streamLocks.set(streamId, next);
    try {
      return await next;
    } finally {
      if (this.streamLocks.get(streamId) === next) this.streamLocks.delete(streamId);
    }
  }

  /**
   * Внутренняя реализация webhook handler'а — выполняется под per-stream mutex'ом.
   */
  private async handleWebhookInternal(streamId: string, orgId: string, action: 'publish' | 'unpublish'): Promise<void> {
    if (action === 'publish') {
      await this.ensureAutoRecording(streamId);
      const started = await this.startBroadcast(streamId); // идемпотентен (isLive guard)
      // Пинг поисковикам — только на фактической смене состояния: повторный
      // webhook по уже живому стриму ничего на странице не меняет.
      if (!('alreadyLive' in started)) {
        this.eventLifecycle.onStreamPublished({ streamId, orgId });
        this.seoPing.streamStateChanged(streamId);
      }
    } else {
      const ended = await this.endBroadcast(streamId);   // идемпотентен (alreadyOff guard)
      if (!('alreadyOff' in ended)) this.seoPing.streamStateChanged(streamId);
    }
  }

  /**
   * Если у Stream'а recordingMode='auto' и запись сейчас выключена — включить
   * (patch MediaMTX + update БД). Вызывается из handleWebhookInternal при
   * первом publishing slot'е, до startBroadcast. На manual — no-op.
   *
   * Любые ошибки на этом шаге логируются, но не прерывают цепочку — broadcast
   * должен открыться даже если MediaMTX не ответил на patch.
   */
  private async ensureAutoRecording(streamId: string): Promise<void> {
    try {
      const s = await this.prisma.stream.findUnique({
        where: { id: streamId },
        select: {
          slug: true,
          recordingEnabled: true,
          recordingMode: true,
          org: { select: { slug: true } },
        },
      });
      if (!s) return;
      if (s.recordingMode !== 'auto') return;
      if (s.recordingEnabled) return;
      await this.mediamtx.setStreamRecording(s.org.slug, s.slug, true);
      await this.prisma.stream.update({
        where: { id: streamId },
        data: { recordingEnabled: true },
      });
    } catch (e: any) {
      this.logger.warn(
        `ensureAutoRecording failed for ${streamId}: ${e?.message ?? e}`,
      );
    }
  }

  private async findStream(orgSlug: string, streamSlug: string) {
    return this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug } },
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Per-Stream API helpers (Step 3) — tenant-scoped lookups + DTO + config PATCH.
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Список Stream'ов орги в форме DTO. Step 3 — возвращает все Stream'ы орги
   * (на практике пока только default; Step 4 разрешит создание дополнительных).
   * ingestKey не включается в листинг — только в GET /:id?reveal=true.
   */
  async listForOrg(orgId: string) {
    const rows = await this.prisma.stream.findMany({
      where: { orgId },
      orderBy: [{ slug: 'asc' }, { createdAt: 'asc' }],
      select: STREAM_DTO_FIELDS,
    });
    return rows.map((r) => this.toDto(r));
  }

  /**
   * Получить Stream по id с проверкой принадлежности орге.
   * Cross-tenant → 404 (не палим существование).
   * reveal=true — возвращает ingestKey в DTO.
   */
  async getByIdForOrg(orgId: string, streamId: string, reveal = false, executorAccountId?: string) {
    const stream = await this.prisma.stream.findFirst({
      where: { id: streamId, ...managedStreamFilter(orgId, executorAccountId) },
      select: {
        ...STREAM_DTO_FIELDS, ingestKey: true,
        // Короткий эфир может целиком пройти между опросами. Отмечаем
        // появление именно записи, которую уже можно увидеть в архиве.
        broadcasts: {
          where: { endedAt: { not: null }, recordings: { some: { slotIndex: 1 } } },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          select: { id: true }, take: 1,
        },
      },
    });
    if (!stream) throw new NotFoundException('Stream not found');
    const pause = await this.currentPause(orgId, stream);
    return {
      ...this.toDto(stream, reveal), pausedAt: pause?.pausedAt ?? null,
      latestRecordedBroadcastId: stream.broadcasts[0]?.id ?? null,
    };
  }

  private async currentPause(orgId: string, stream: { id: string; isLive: boolean; currentBroadcastId: string | null }) {
    if (stream.isLive || !stream.currentBroadcastId) return null;
    return this.prisma.broadcast.findFirst({
      where: { id: stream.currentBroadcastId, streamId: stream.id, stream: { orgId }, endedAt: null },
      select: { id: true, pausedAt: true },
    });
  }

  /**
   * Список завершённых Broadcast'ов Stream'а (tenant-scoped). Cross-tenant → 404.
   * Shape совпадает с PublicService.getOrgBroadcasts: recording (singular) вместо recordings[].
   */
  async listBroadcastsForOrg(orgId: string, streamId: string) {
    await this.loadForOrg(orgId, streamId); // 404 если чужой/не существует
    const broadcasts = await this.prisma.broadcast.findMany({
      where: { streamId, endedAt: { not: null } },
      orderBy: { startedAt: 'desc' },
      select: {
        id: true,
        title: true,
        description: true,
        startedAt: true,
        endedAt: true,
        recordings: {
          where: { slotIndex: 1 },
          select: { id: true, status: true, fileSize: true, duration: true },
          take: 1,
        },
        previewImagePath: true,
      },
    });
    return broadcasts.map(({ recordings, previewImagePath, ...rest }) => ({
      ...rest,
      hasPreview: !!previewImagePath,
      recording: toRecordingSummary(recordings[0]),
    }));
  }

  /**
   * Загружает Stream и проверяет принадлежность орге.
   * Возвращает row или бросает 404. Используется side-effect методами.
   */
  private async loadForOrg(orgId: string, streamId: string, executorAccountId?: string) {
    const stream = await this.prisma.stream.findFirst({
      where: { id: streamId, ...managedStreamFilter(orgId, executorAccountId) },
      include: { org: { select: { slug: true } } },
    });
    if (!stream) throw new NotFoundException('Stream not found');
    return stream;
  }

  /**
   * Rotate-key с проверкой tenant. Cross-tenant → 404.
   */
  async rotateKeyForOrg(orgId: string, streamId: string, executorAccountId?: string) {
    return this.rotateKey(streamId, managedStreamFilter(orgId, executorAccountId));
  }

  /**
   * Принудительно завершить активный Broadcast Stream'а. MediaMTX push не останавливаем —
   * только закрываем Broadcast и сбрасываем isLive. Если Stream не live → {alreadyOff:true}.
   * Cross-tenant → 404.
   */
  async forceStop(orgId: string, streamId: string) {
    await this.loadForOrg(orgId, streamId);
    return this.withStreamLock(streamId, () => this.endBroadcast(streamId));
  }

  /**
   * Управление записью Stream'а. Опции независимы:
   *   - enabled: переключает текущее состояние записи (patches MediaMTX paths)
   *   - mode: 'auto' | 'manual' — политика автостарта при publish (см. handleWebhook)
   *
   * Source of truth — БД (recordingEnabled, recordingMode). MediaMTX `record`
   * патчится только когда передан enabled. Cross-tenant → 404.
   */
  async setRecording(
    orgId: string,
    streamId: string,
    body: RecordingPatch,
    executorAccountId?: string,
  ) {
    return this.withStreamLock(streamId, async () => {
      const stream = await this.loadForOrg(orgId, streamId, executorAccountId);
      const { enabled, mode, expected } = body;
      if ((enabled !== undefined && typeof enabled !== 'boolean') ||
          (mode !== undefined && mode !== 'auto' && mode !== 'manual')) {
        throw new BadRequestException('Неверные параметры записи');
      }
      if (expected !== undefined && (!expected ||
          (expected.broadcastId !== null && typeof expected.broadcastId !== 'string') ||
          (expected.pausedAt !== null && typeof expected.pausedAt !== 'string'))) {
        throw new BadRequestException('Неверное состояние эфира');
      }
      if (enabled === undefined && mode === undefined) return this.toDto(stream);
      const pause = await this.currentPause(orgId, stream);
      if (expected && (expected.broadcastId !== stream.currentBroadcastId ||
          expected.pausedAt !== (pause?.pausedAt?.toISOString() ?? null) ||
          (!stream.isLive && stream.currentBroadcastId && !pause?.pausedAt))) {
        throw new ConflictException('Состояние эфира изменилось');
      }
      const finish = enabled === false || mode === 'auto' ? pause : null;
      if (finish?.pausedAt) {
        // Сигнал мог уже вернуться, пока publish-webhook ещё в пути.
        const ready = await this.mediamtx.listReadyPaths().catch(() => {
          throw new ServiceUnavailableException('Не удалось проверить сигнал');
        });
        if (ready.has(mediamtxPathForStream(stream.org.slug, stream.slug))) {
          throw new ConflictException('Сигнал уже восстановился');
        }
      }
      return this.toDto(await this.saveRecording(stream, body, finish, executorAccountId));
    });
  }

  /** Вызывается под блокировкой канала. */
  private async saveRecording(
    stream: { id: string; orgId: string; slug: string; org: { slug: string } },
    { enabled, mode }: RecordingPatch,
    finish: { id: string; pausedAt: Date | null } | null,
    executorAccountId?: string,
  ) {
    // Проверяем назначение в UPDATE до команды MediaMTX. При ошибке команды
    // откатываются и флаги, и закрытие паузы. У PATCH таймаут 5 с.
    const updated = await this.prisma.$transaction(async tx => {
      const row = await tx.stream.update({
        where: { id: stream.id, ...managedStreamFilter(stream.orgId, executorAccountId) },
        data: {
          recordingEnabled: enabled, recordingMode: mode,
          ...(finish?.pausedAt && { currentBroadcastId: null }),
        },
      });
      if (finish?.pausedAt) {
        await tx.broadcast.update({
          where: { id: finish.id, streamId: stream.id, endedAt: null, pausedAt: finish.pausedAt },
          data: { endedAt: finish.pausedAt, pausedAt: null },
        });
      }
      if (enabled !== undefined) {
        try {
          await this.mediamtx.setStreamRecording(stream.org.slug, stream.slug, enabled);
        } catch {
          throw new ServiceUnavailableException('Не удалось изменить запись. Проверьте сигнал и повторите команду.');
        }
      }
      return row;
    }, { timeout: 10_000 }).catch(handleMissingStream);

    // Переносим исходники до следующего publish. Конвертация идёт в фоне.
    if (finish?.pausedAt) {
      const path = mediamtxPathForStream(stream.org.slug, stream.slug);
      await this.recording.onStreamEnded(finish.id, path).catch((err) =>
        this.logger.error(`glue finalize onStreamEnded failed for ${finish.id}: ${err?.message ?? err}`),
      );
    }
    return updated;
  }

  /**
   * POST /v1/org/streams — создать новый Stream внутри орги.
   *
   * Slug должен быть непустым и уникальным per orgId (БД-ограничение
   * `@@unique([orgId, slug])`) — пустой slug блокируется
   * {@link validateStreamSlug}.
   *
   * Атомарность:
   *   1. Prisma create — генерируется ingestKey, сохраняется row.
   *   2. MediaMTX addStreamPaths.
   *   3. Если шаг 2 упал — Prisma row удаляется, чтобы не оставлять Stream без
   *      MediaMTX-путей (vMix не сможет паблишить и пользователь застрянет).
   *
   * Возможные ошибки:
   *   - BadRequestException — невалидный slug.
   *   - ConflictException (409) — slug уже занят в пределах орги (Prisma P2002).
   *   - InternalServerErrorException — MediaMTX упал; Prisma откатилась.
   */
  async createForOrg(orgId: string, input: CreateStreamInput) {
    // 1) Валидация slug.
    const slug = validateStreamSlug(input.slug);

    // 2) Резолвим название орги для последующего MediaMTX-вызова до Prisma write,
    //    чтобы избежать orphan row если орга вдруг не существует.
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { slug: true },
    });
    if (!org) throw new NotFoundException('Organization not found');

    const ingestKey = randomBytes(18).toString('base64url');
    const name = input.name ?? slug;

    // 3) Prisma create.
    let created: any;
    try {
      created = await this.prisma.stream.create({
        data: {
          orgId,
          slug,
          name,
          description: input.description,
          ingestKey,
          isPublic: true,
          previewMode: 'multicam',
        },
        select: { ...STREAM_DTO_FIELDS, ingestKey: true },
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        throw new ConflictException(`Stream slug '${slug}' already taken in this organization`);
      }
      throw e;
    }

    // 4) MediaMTX add. При падении — откатываем Prisma (orphan row хуже чем 500).
    try {
      await this.mediamtx.addStreamPaths(org.slug, slug, ingestKey, created.recordingEnabled);
    } catch (err: any) {
      try {
        await this.prisma.stream.delete({ where: { id: created.id } });
      } catch (rollbackErr: any) {
        this.logger.error(
          `Rollback Prisma after MediaMTX addStreamPaths failure FAILED for stream ${created.id}: ${rollbackErr?.message ?? rollbackErr}`,
        );
      }
      this.logger.error(
        `MediaMTX addStreamPaths failed for new stream ${created.id} (${org.slug}/${slug}); Prisma reverted: ${err?.message ?? err}`,
      );
      throw new InternalServerErrorException('Failed to register MediaMTX paths; stream creation reverted');
    }

    // Без reveal — DTO без ingestKey (как list).
    return this.toDto(created);
  }

  /**
   * DELETE /v1/org/streams/:id — удалить Stream орги.
   *
   * Защиты:
   *   - cross-tenant → 404 ({@link loadForOrg}).
   *
   * Атомарность:
   *   1. S3-архив записей Stream'а — до каскада, пока Recording'и можно найти.
   *      Ошибка хранилища прерывает удаление ДО того, как тронуты пути
   *      MediaMTX: Stream остаётся рабочим, удаление можно повторить.
   *   2. MediaMTX deleteStreamPaths (best-effort, идемпотентно).
   *      Если упал — log warn, но продолжаем. Оставлять Prisma row при удалённых
   *      MediaMTX-путях гораздо хуже: vMix не сможет паблишить, а Studio будет
   *      показывать «живой» Stream.
   *   3. Prisma delete (каскад на Broadcast → Recording через onDelete:Cascade).
   *
   * Возвращает `{ ok: true }`.
   */
  async deleteForOrg(orgId: string, streamId: string) {
    const stream = await this.loadForOrg(orgId, streamId);

    // Не удаляем Stream пока он в live-режиме: иначе на лету пропадут
    // MediaMTX-пути под активным publish'ем (vMix получит ошибку), а зрители
    // увидят чёрный экран без feedback'а. Owner должен явно остановить
    // Broadcast (`POST /v1/org/streams/:id/stop`) — это закроет recording'и
    // и SlotState, и только после этого DELETE безопасен.
    if (stream.isLive || stream.currentBroadcastId) {
      throw new ConflictException(
        'Stream is currently live. Stop the broadcast first before deleting.',
      );
    }

    // 1) Архив записей в S3 — до каскада, пока Recording'и ещё можно найти.
    //    Ошибка хранилища прерывает удаление: лучше повторить его, чем оставить
    //    видео, которое уже никто не увидит и не удалит. Первым — чтобы сбой
    //    S3 не оставил Stream без путей приёма.
    await this.recording.deleteRecordingsForStreams([streamId]);

    // 2) MediaMTX delete — best-effort.
    try {
      await this.mediamtx.deleteStreamPaths(stream.org.slug, stream.slug);
    } catch (err: any) {
      this.logger.warn(
        `MediaMTX deleteStreamPaths failed for stream ${streamId} (${stream.org.slug}/${stream.slug}); continuing with Prisma delete: ${err?.message ?? err}`,
      );
    }

    // 3) Prisma delete. Broadcast'ы Stream'а удалятся через onDelete:Cascade,
    //    Recording'и — через каскад от Broadcast.
    await this.prisma.stream.delete({ where: { id: streamId } });
    return { ok: true };
  }

  /**
   * PATCH /v1/org/streams/:id — обновление конфигурации Stream'а.
   *
   * Поддерживает: name, description, previewMode, feedMode, isPublic.
   * Закрытие (isPublic: true → false) всегда выпускает НОВЫЙ previewKey:
   * ссылка из прошлой приватной сессии не должна открывать следующую.
   * Повторный isPublic=false у уже приватного ключ не трогает.
   * При isPublic=true previewKey обнуляется — приватный адрес гаснет.
   */
  async updateConfig(orgId: string, streamId: string, body: UpdateStreamConfigInput, executorAccountId?: string) {
    const current = await this.loadForOrg(orgId, streamId, executorAccountId);

    if (body.previewMode !== undefined && !VALID_PREVIEW_MODES.includes(body.previewMode)) {
      throw new BadRequestException(
        `Invalid previewMode. Allowed: ${VALID_PREVIEW_MODES.join(', ')}`,
      );
    }
    if (body.feedMode !== undefined && body.feedMode !== 'single' && body.feedMode !== 'composite') {
      throw new BadRequestException('feedMode must be "single" or "composite"');
    }

    const updateData: Record<string, any> = {};
    if (body.name !== undefined) updateData.name = body.name;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.previewMode !== undefined) updateData.previewMode = body.previewMode;
    if (body.feedMode !== undefined) updateData.feedMode = body.feedMode;

    if (body.isPublic === false) {
      if (current.isPublic || !current.previewKey) {
        updateData.previewKey = newPreviewKey();
      }
      updateData.isPublic = false;
    } else if (body.isPublic === true) {
      updateData.previewKey = null;
      updateData.isPublic = true;
    }

    const updated = await this.prisma.stream.update({
      where: { id: streamId, ...managedStreamFilter(orgId, executorAccountId) },
      data: updateData,
      select: { ...STREAM_DTO_FIELDS, ingestKey: true },
    }).catch(handleMissingStream);

    if (body.isPublic !== undefined && body.isPublic !== current.isPublic) {
      this.onAccessChanged(streamId, !body.isPublic);
    }

    return this.toDto(updated);
  }

  /**
   * POST /v1/org/streams/:id/rotate-preview-key — новая ссылка для зрителей
   * приватного Stream'а. Старая ссылка гаснет сразу, её зрители отключаются.
   * У публичного Stream'а ссылки нет — 400.
   */
  async rotatePreviewKeyForOrg(orgId: string, streamId: string, executorAccountId?: string) {
    const current = await this.loadForOrg(orgId, streamId, executorAccountId);
    if (current.isPublic) {
      throw new BadRequestException('Ссылка с ключом есть только у приватной трансляции');
    }
    const updated = await this.prisma.stream.update({
      where: { id: streamId, ...managedStreamFilter(orgId, executorAccountId) },
      data: { previewKey: newPreviewKey() },
      select: { ...STREAM_DTO_FIELDS, ingestKey: true },
    }).catch(handleMissingStream);
    this.onAccessChanged(streamId, true);
    return this.toDto(updated);
  }

  /**
   * Режим доступа сменился — гасим всё, что помнит прежний: кэш доступа
   * live HLS (иначе старый адрес жил бы ещё до 5 секунд) и комнату чата
   * (`revoke` — доступ сузился, текущих зрителей отключаем).
   */
  private onAccessChanged(streamId: string, revoke: boolean) {
    this.liveAccess.invalidate();
    this.chatGateway.accessChanged(streamId, revoke);
  }

  /**
   * Статичное превью Stream'а (показывается когда Stream offline).
   * Хранится в S3 (`images/stream/<streamId>.jpg`) — ключ по Stream.id
   * (slug можно переименовать, id стабилен). Cross-tenant → 404.
   */
  async uploadPreviewForOrg(orgId: string, streamId: string, fileBuffer: Buffer, executorAccountId?: string):
    Promise<{ ok: true; previewImagePath: string }> {
    await this.loadForOrg(orgId, streamId, executorAccountId);
    const key = `images/stream/${streamId}.jpg`;
    await this.images.upload(key, fileBuffer);
    await this.prisma.stream.update({
      where: { id: streamId, ...managedStreamFilter(orgId, executorAccountId) },
      data: { previewImagePath: key },
    }).catch(handleMissingStream);
    return { ok: true, previewImagePath: key };
  }

  async deletePreviewForOrg(orgId: string, streamId: string): Promise<{ ok: true }> {
    await this.loadForOrg(orgId, streamId);
    await this.images.delete(`images/stream/${streamId}.jpg`);
    await this.prisma.stream.update({
      where: { id: streamId },
      data: { previewImagePath: null },
    });
    return { ok: true };
  }

  /**
   * Очистить чат конкретного Stream'а. Cross-tenant → 404.
   */
  async clearChatForOrg(orgId: string, streamId: string) {
    const stream = await this.loadForOrg(orgId, streamId);
    const { deleted, eventId } = await this.chatService.clearMessagesByStream(streamId);
    if (eventId) this.chatGateway.broadcastEventChatCleared(eventId);
    else this.chatGateway.broadcastChatCleared(stream.org.slug, streamId);
    return { deleted };
  }

  /**
   * Нормализация row в DTO. ingestKey пропускается, если reveal=false.
   */
  private toDto(row: any, reveal = false) {
    const dto: any = {
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      isPublic: row.isPublic,
      previewKey: row.previewKey,
      previewMode: row.previewMode,
      feedMode: row.feedMode,
      previewImagePath: row.previewImagePath ?? null,
      isLive: row.isLive,
      recordingEnabled: row.recordingEnabled,
      recordingMode: row.recordingMode,
      ingestKeyCreatedAt: row.ingestKeyCreatedAt,
      currentBroadcastId: row.currentBroadcastId ?? null,
      createdAt: row.createdAt,
    };
    if (reveal && row.ingestKey !== undefined) dto.ingestKey = row.ingestKey;
    return dto;
  }
}
