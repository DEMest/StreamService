import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OverviewLayoutDto } from '../common/viewer-layout.dto';
import { eventStatusWhereSql } from '../event/event-status';
import { publicEventWhereSql } from '../event/event-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { ImageService } from '../storage/image.service';
import { toRecordingSummary } from '../recording/recording-summary';
import { canView, liveHlsUrl, mediaUrlPrefix } from '../stream/stream-access';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { LiveStreamPageDto, LiveTournamentDto } from './live-stream.dto';

interface LiveStreamPosition {
  streamId: string;
  filtersKey?: string;
  subscribed?: boolean;
}

interface LiveStreamRow {
  id: string;
  slug: string;
  name: string;
  org: { slug: string; name: string };
  subscribed?: boolean;
}

function readLiveStreamPosition(raw: string, filtersKey?: string): LiveStreamPosition {
  return decodeCursor(raw, (value): value is LiveStreamPosition => {
    if (!value || typeof value !== 'object') return false;
    const cursor = value as Partial<LiveStreamPosition>;
    return typeof cursor.streamId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(cursor.streamId)
      && cursor.filtersKey === filtersKey
      && (filtersKey ? typeof cursor.subscribed === 'boolean' : cursor.subscribed === undefined);
  });
}

/**
 * DTO `/v1/public/orgs/:orgSlug/streams/:streamSlug/stream` для viewer'а.
 */
export interface PublicStreamDto {
  tournaments?: LiveTournamentDto[];
  replayEventId?: string;
  scoreboard?: { venueId: string; eventId: string; quad: number | null }[];
  hlsUrl: string;
  feedMode: 'single' | 'composite';
}

/**
 * Карточка каталога — одна на орг (`GET /v1/public/orgs`). Превью карточки —
 * ТОЛЬКО картинка орги (`/orgs/:orgSlug/image`); стримовые thumbnail'ы на
 * карточках больше не используются (решение пользователя).
 */
export interface CatalogOrgCard {
  orgSlug: string;
  orgName: string;
  liveCount: number;
  hasImage: boolean;
}

/**
 * Обзор орги (`GET /v1/public/orgs/:orgSlug`) — список её публичных Stream'ов.
 */
export interface OrgOverviewDto {
  overviewLayout?: { preset: OverviewLayoutDto['preset']; slugs: string[] };
  orgSlug: string;
  orgName: string;
  orgDescription: string | null;
  hasImage: boolean;
  streams: Array<{
    streamSlug: string;
    streamName: string;
    tournaments?: LiveTournamentDto[];
    isLive: boolean;
    hlsUrl?: string;
    previewMode: string;
    hasCustomPreview: boolean;
  }>;
}

/**
 * Элемент плоского глобального архива (`GET /v1/public/broadcasts`) —
 * запись помечена orgSlug/orgName/streamSlug/streamName, чтобы карточка на
 * `/archive` показывала, чья это запись, без перехода на обзор орги.
 */
export interface PublicArchiveItem {
  id: string;
  title: string;
  description: string | null;
  startedAt: Date;
  endedAt: Date | null;
  hasPreview: boolean;
  recording: ReturnType<typeof toRecordingSummary>;
  orgSlug: string;
  orgName: string;
  streamSlug: string;
  streamName: string;
}

@Injectable()
export class PublicService {
  constructor(
    private prisma: PrismaService,
    private thumbnail: ThumbnailService,
    private images: ImageService,
  ) {}

  /**
   * Каталог — одна карточка на орг. `liveCount` — число текущих live
   * публичных Stream'ов. `hasImage` — есть ли у орги картинка
   * (`/orgs/:orgSlug/image`) для превью карточки.
   */
  async getCatalog(): Promise<CatalogOrgCard[]> {
    const orgs = await this.prisma.organization.findMany({
      where: { isActive: true },
      select: {
        slug: true,
        name: true,
        createdAt: true,
        imagePath: true,
        streams: {
          where: { isPublic: true },
          select: { isLive: true },
        },
      },
    });

    const cards = orgs.map((org) => ({
      orgSlug: org.slug,
      orgName: org.name,
      liveCount: org.streams.filter((s) => s.isLive).length,
      hasImage: !!org.imagePath,
      _createdAt: org.createdAt,
    }));

    // Сначала орги с liveCount > 0 (сами между собой — по createdAt DESC,
    // НЕ по величине liveCount), потом офлайн-орги (тоже по createdAt DESC).
    cards.sort((a, b) => {
      const aLive = a.liveCount > 0;
      const bLive = b.liveCount > 0;
      if (aLive !== bLive) return aLive ? -1 : 1;
      return b._createdAt.getTime() - a._createdAt.getTime();
    });

    return cards.map(({ _createdAt, ...rest }) => rest);
  }

  private personalizedStreams(accountId: string, take: number, cursor?: LiveStreamPosition) {
    // У нескольких ковров может быть один поток. EXISTS сохраняет одну карточку и одну позицию.
    const after = cursor ? Prisma.sql`WHERE subscribed < ${cursor.subscribed}
      OR (subscribed = ${cursor.subscribed} AND id > ${cursor.streamId})` : Prisma.empty;
    return this.prisma.$queryRaw<LiveStreamRow[]>`
      SELECT * FROM (
        SELECT s.id, s.slug, s.name, json_build_object('slug', o.slug, 'name', o.name) AS org,
          EXISTS (
            SELECT 1 FROM "Venue" v
            JOIN "Event" e ON e.id = v."eventId"
            JOIN "TournamentSubscription" t ON t."eventId" = e.id
            WHERE v."streamId" = s.id AND e."orgId" = s."orgId" AND t."accountId" = ${accountId}
              AND ${publicEventWhereSql} AND ${eventStatusWhereSql.live}
          ) AS subscribed
        FROM "Stream" s JOIN "Organization" o ON o.id = s."orgId"
        WHERE s."isLive" AND s."isPublic" AND o."isActive"
      ) ranked
      ${after}
      ORDER BY subscribed DESC, id ASC LIMIT ${take}`;
  }

  private guestStreams(take: number, cursor?: LiveStreamPosition) {
    return this.prisma.stream.findMany({
      where: {
        isLive: true,
        isPublic: true,
        org: { isActive: true },
        ...(cursor && { id: { gt: cursor.streamId } }),
      },
      orderBy: { id: 'asc' },
      take,
      select: {
        id: true,
        slug: true,
        name: true,
        org: { select: { slug: true, name: true } },
      },
    });
  }

  // Связи добавляем после пагинации. У составного кадра несколько ковров
  // одного турнира, а один канал может быть назначен и разным турнирам.
  private async liveTournaments(streamIds: string[]) {
    const byStream = new Map<string, LiveTournamentDto[]>();
    if (!streamIds.length) return byStream;
    const rows = await this.prisma.$queryRaw<(LiveTournamentDto & { streamId: string })[]>`
      SELECT DISTINCT s.id AS "streamId", e.id, e.title
      FROM "Stream" s
      JOIN "Venue" v ON v."streamId" = s.id
      JOIN "Event" e ON e.id = v."eventId" AND e."orgId" = s."orgId"
      JOIN "Organization" o ON o.id = s."orgId"
      WHERE s.id IN (${Prisma.join(streamIds)}) AND s."isLive" AND s."isPublic"
        AND ${publicEventWhereSql} AND ${eventStatusWhereSql.live}
      ORDER BY e.title, e.id`;
    for (const { streamId, id, title } of rows) {
      const tournaments = byStream.get(streamId) ?? [];
      tournaments.push({ id, title });
      byStream.set(streamId, tournaments);
    }
    return byStream;
  }

  async getLiveStreams(query: CursorQueryDto, accountId?: string): Promise<LiveStreamPageDto> {
    const filtersKey = accountId ? createHash('sha256').update(accountId).digest('hex') : undefined;
    const cursor = query.cursor === undefined ? undefined : readLiveStreamPosition(query.cursor, filtersKey);
    const streams: LiveStreamRow[] = accountId
      ? await this.personalizedStreams(accountId, query.limit + 1, cursor)
      : await this.guestStreams(query.limit + 1, cursor);
    const { items, nextCursor } = toCursorPage(streams, query.limit, (last) => ({
      streamId: last.id, subscribed: last.subscribed, filtersKey,
    }));
    const tournaments = await this.liveTournaments(items.map(s => s.id));
    return {
      items: items.map(({ id, org, slug, name }) => ({
        tournaments: tournaments.get(id),
        orgSlug: org.slug,
        orgName: org.name,
        streamSlug: slug,
        streamName: name,
        thumbnailUrl: slug
          ? `${mediaUrlPrefix(org.slug, slug, { isPublic: true, previewKey: null })}/thumbnail`
          : null,
      })),
      nextCursor,
    };
  }

  /**
   * GET /v1/public/orgs/:orgSlug — обзор орги: список публичных Stream'ов.
   * Пустой список `streams: []` — валидный ответ (не 404), фронт показывает
   * пустое состояние. 404 — только если орги нет / неактивна.
   */
  async getOrgOverview(orgSlug: string): Promise<OrgOverviewDto> {
    const org = await this.prisma.organization.findFirst({
      where: { slug: orgSlug, isActive: true },
      select: {
        slug: true,
        name: true,
        description: true,
        imagePath: true,
        overviewLayout: true,
        streams: {
          where: { isPublic: true },
          orderBy: [{ isLive: 'desc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            slug: true,
            name: true,
            isLive: true,
            previewMode: true,
            previewImagePath: true,
          },
        },
      },
    });
    if (!org) throw new NotFoundException('Organization not found');

    // Не выдаём ID и адреса каналов, которые после сохранения стали приватными.
    const layout = org.overviewLayout as unknown as OverviewLayoutDto | null;
    const slugs = new Map(org.streams.map(s => [s.id, s.slug]));
    const tournaments = await this.liveTournaments(org.streams.filter(s => s.isLive).map(s => s.id));
    return {
      ...(layout && { overviewLayout: {
        preset: layout.preset, slugs: layout.order.flatMap(id => slugs.get(id) ?? []),
      } }),
      orgSlug: org.slug,
      orgName: org.name,
      orgDescription: org.description,
      hasImage: !!org.imagePath,
      streams: org.streams.map((s) => ({
        tournaments: tournaments.get(s.id),
        streamSlug: s.slug,
        streamName: s.name,
        isLive: s.isLive,
        // Здесь уже отобраны только открытые каналы. Сетка получает весь
        // список сразу, без дополнительного запроса /stream на каждую камеру.
        ...(s.isLive && { hlsUrl: liveHlsUrl(org.slug, s.slug, { isPublic: true, previewKey: null }) }),
        previewMode: s.previewMode,
        hasCustomPreview: !!s.previewImagePath,
      })),
    };
  }

  /**
   * Картинка орги для карточек каталога/архива.
   * 404 — орги нет / неактивна / картинка не загружена / объект недоступен.
   */
  async getOrgImage(orgSlug: string): Promise<Buffer> {
    const org = await this.prisma.organization.findFirst({
      where: { slug: orgSlug, isActive: true },
      select: { imagePath: true },
    });
    if (!org?.imagePath) throw new NotFoundException('Organization image not found');
    const buf = await this.images.serve(org.imagePath);
    if (!buf) throw new NotFoundException('Organization image not found');
    return buf;
  }

  /**
   * Thumbnail для Stream'а. streamSlug ОБЯЗАТЕЛЕН — каждый Stream самостоятелен.
   * Во время эфира это свежий кадр из него, поэтому у приватного Stream'а —
   * только с ключом: иначе закрытый эфир утекал бы кадром раз в 30 секунд.
   */
  async getThumbnail(orgSlug: string, streamSlug: string, key?: string): Promise<{ buffer: Buffer; maxAge: number }> {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      select: { isLive: true, previewMode: true, previewImagePath: true, isPublic: true, previewKey: true },
    });
    if (!stream || !canView(stream, key)) throw new NotFoundException('Stream not found');

    if (stream.isLive) {
      const snapshotKey = `${orgSlug}/${streamSlug}`;
      const buf = await this.thumbnail.getSnapshot(snapshotKey, stream.previewMode);
      if (!buf) throw new NotFoundException('Snapshot not available');
      return { buffer: buf, maxAge: 30 };
    }

    if (stream.previewImagePath) {
      const buf = await this.images.serve(stream.previewImagePath);
      if (!buf) throw new NotFoundException('Preview image not found');
      return { buffer: buf, maxAge: 300 };
    }

    throw new NotFoundException('No preview available');
  }

  /**
   * Метаданные Stream'а для watch-страницы. streamSlug обязателен.
   * 404 — если орги нет / неактивна / Stream'а с таким streamSlug нет.
   * Приватный Stream без правильного key → «заглушка» с accessDenied=true.
   */
  async getOrgWatch(orgSlug: string, streamSlug: string, key?: string) {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        isLive: true,
        isPublic: true,
        previewKey: true,
        feedMode: true,
        org: { select: { slug: true, name: true, description: true, imagePath: true } },
      },
    });
    if (!stream) throw new NotFoundException('Stream not found');

    if (!canView(stream, key)) {
      return {
        slug: stream.org.slug,
        name: stream.org.name,
        hasImage: !!stream.org.imagePath,
        streamSlug: stream.slug,
        isLive: false,
        streamTitle: '',
        streamDescription: null,
        streamIsPublic: false,
        feedMode: stream.feedMode,
        accessDenied: true,
      };
    }

    return {
      slug: stream.org.slug,
      name: stream.org.name,
      description: stream.org.description,
      hasImage: !!stream.org.imagePath,
      streamSlug: stream.slug,
      isLive: stream.isLive,
      streamTitle: stream.name,
      streamDescription: stream.description,
      streamIsPublic: stream.isPublic,
      feedMode: stream.feedMode,
    };
  }

  /**
   * GET /v1/public/orgs/:orgSlug/streams/:streamSlug/stream — конфиг живого
   * стрима. Возвращает {@link PublicStreamDto}. 404 — если Stream'а нет, не
   * активна орга, не live, или приватный + key не совпадает.
   */
  async getStreamUrl(orgSlug: string, streamSlug: string, key?: string): Promise<PublicStreamDto> {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      select: {
        venues: {
          where: {
            event: { publishedAt: { not: null }, endedAt: null, org: { slug: orgSlug, isActive: true } },
          },
          select: {
            id: true, eventId: true, quad: true, scoreSource: true,
            event: { select: { startedAt: true, title: true } },
          },
        },
        isLive: true,
        isPublic: true,
        previewKey: true,
        feedMode: true,
      },
    });
    if (!stream || !stream.isLive) throw new NotFoundException('No live stream');
    if (!canView(stream, key)) {
      throw new NotFoundException('No live stream');
    }

    // У прямой ссылки на канал нет контекста турнира. При нескольких турнирах
    // зритель увидит записи только на странице выбранного турнира.
    const venues = stream.venues ?? [];
    const events = new Map(venues.filter(v => v.event.startedAt).map(v => [v.eventId, v.event.title]));
    const tournaments = stream.isPublic ? Array.from(events, ([id, title]) => ({ id, title })) : [];
    const scoreboard = venues.filter(v => v.scoreSource === 'uww')
      .map(({ id, eventId, quad }) => ({ venueId: id, eventId, quad }));
    return {
      hlsUrl: liveHlsUrl(orgSlug, streamSlug, stream),
      ...(tournaments.length > 0 && { tournaments }),
      ...(tournaments.length === 1 && { replayEventId: tournaments[0].id }),
      ...(scoreboard.length > 0 && { scoreboard }),
      feedMode: stream.feedMode as 'single' | 'composite',
    };
  }

  /**
   * Список broadcast'ов конкретного Stream'а. streamSlug обязателен.
   * `hlsUrl` записи собирает сервер: у приватного Stream'а архив играет только
   * адрес с ключом (см. `stream-access.ts`).
   */
  async getOrgBroadcasts(orgSlug: string, streamSlug: string, key?: string) {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      select: { id: true, isPublic: true, previewKey: true },
    });
    if (!stream) throw new NotFoundException('Stream not found');
    if (!canView(stream, key)) return [];
    const mediaPrefix = mediaUrlPrefix(orgSlug, streamSlug, stream);

    const broadcasts = await this.prisma.broadcast.findMany({
      where: { streamId: stream.id, endedAt: { not: null } },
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
      hlsUrl: `${mediaPrefix}/broadcasts/${rest.id}/recording/hls/master.m3u8`,
    }));
  }

  /**
   * GET /v1/public/broadcasts — плоский список всех записей по всем публичным
   * Stream'ам активных орг, отсортированный по startedAt DESC. Питает
   * `/archive` (глубина 1: все видео сразу, без выбора орги/Stream'а).
   * Приватные Stream'ы сюда не попадают — глобально нет previewKey-контекста.
   */
  async getGlobalArchive(): Promise<PublicArchiveItem[]> {
    const broadcasts = await this.prisma.broadcast.findMany({
      where: {
        endedAt: { not: null },
        stream: { isPublic: true, org: { isActive: true } },
      },
      orderBy: { startedAt: 'desc' },
      select: {
        id: true,
        title: true,
        description: true,
        startedAt: true,
        endedAt: true,
        previewImagePath: true,
        stream: {
          select: {
            slug: true,
            name: true,
            org: { select: { slug: true, name: true } },
          },
        },
        recordings: {
          where: { slotIndex: 1 },
          select: { id: true, status: true, fileSize: true, duration: true },
          take: 1,
        },
      },
    });

    return broadcasts.map(({ recordings, previewImagePath, stream, ...rest }) => ({
      ...rest,
      hasPreview: !!previewImagePath,
      recording: toRecordingSummary(recordings[0]),
      orgSlug: stream.org.slug,
      orgName: stream.org.name,
      streamSlug: stream.slug,
      streamName: stream.name,
    }));
  }

  /**
   * Превью записи (S3-прокси). Гейт как у списка broadcasts: приватный Stream
   * без правильного key → 404 (существование не палим).
   */
  async getBroadcastPreview(orgSlug: string, streamSlug: string, broadcastId: string, key?: string): Promise<Buffer> {
    const stream = await this.prisma.stream.findFirst({
      where: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      select: { id: true, isPublic: true, previewKey: true },
    });
    if (!stream || !canView(stream, key)) throw new NotFoundException('Stream not found');

    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id: broadcastId, streamId: stream.id },
      select: { previewImagePath: true },
    });
    if (!broadcast?.previewImagePath) throw new NotFoundException('Broadcast preview not found');
    const buf = await this.images.serve(broadcast.previewImagePath);
    if (!buf) throw new NotFoundException('Broadcast preview not found');
    return buf;
  }
}
