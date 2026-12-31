import { Controller, Get, Logger, Param, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { RecordingService } from './recording.service';
import { ArchiveCdnService } from './archive-cdn.service';
import { DOWNLOAD_FILE, VOD_PLAYLIST } from './hls-vod';
import { LiveAccessCache } from './live-access-cache';
import { S3Service } from '../storage/s3.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { managedStreamFilter, ManageStream, StreamOperator } from '../stream/stream-management';
import { PrismaService } from '../prisma/prisma.service';
import { canServeMedia } from '../stream/stream-access';
import * as fs from 'fs';
import * as path from 'path';

const HLS_LIVE_ROOT = '/hls/live';
const gzipPlaylist = promisify(gzip);
// Каталог legacy-потока содержит также каталоги именованных потоков.
const LEGACY_LIVE_FILE = /^(?:master\.m3u8|(?:hd|p720|p480|p240)\/(?:index\.m3u8|seg(?:-[a-f0-9-]+-)?\d+\.ts))$/;

/**
 * Медиа приватного Stream'а живёт по адресу с ключом в пути
 * (`…/private/<key>/…`), публичного — по обычному; см. `stream-access.ts`.
 * Несовпадение адреса с режимом — всегда 404, как и несуществующий стрим:
 * медиа-адрес не отличает «закрыт» от «нет такого».
 *
 * На общем CDN доступны только подписанные фрагменты выбранных публичных записей.
 */
@Controller()
export class RecordingController {
  private readonly logger = new Logger(RecordingController.name);

  constructor(
    private recording: RecordingService,
    private s3: S3Service,
    private prisma: PrismaService,
    private liveAccess: LiveAccessCache,
    private archiveCdn: ArchiveCdnService,
  ) {}

  // ─────────── archive HLS ───────────
  // Каждый Stream орги имеет свой набор broadcast'ов; URL включает явный
  // /streams/<streamSlug>/ сегмент.

  @Get('v1/public/orgs/:orgSlug/streams/:streamSlug/broadcasts/:broadcastId/recording/hls/*')
  async serveHlsNamed(
    @Param('orgSlug') orgSlug: string,
    @Param('streamSlug') streamSlug: string,
    @Param('broadcastId') broadcastId: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveArchiveHlsImpl(orgSlug, streamSlug, undefined, broadcastId, wildcard, res);
  }

  /** Архив приватного Stream'а — только по адресу с текущим ключом. */
  @Get('v1/public/orgs/:orgSlug/streams/:streamSlug/private/:key/broadcasts/:broadcastId/recording/hls/*')
  async serveHlsNamedPrivate(
    @Param('orgSlug') orgSlug: string,
    @Param('streamSlug') streamSlug: string,
    @Param('key') key: string,
    @Param('broadcastId') broadcastId: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveArchiveHlsImpl(orgSlug, streamSlug, key, broadcastId, wildcard, res);
  }

  /**
   * Тот же archive HLS, но для дефолтного Stream'а орги (`slug=''`) — без
   * `/streams/<streamSlug>/` сегмента: пустой URL-сегмент между двумя `/` не
   * матчится Express'ом, поэтому это отдельный роут, а не `:streamSlug=''`.
   */
  @Get('v1/public/orgs/:orgSlug/broadcasts/:broadcastId/recording/hls/*')
  async serveHlsDefault(
    @Param('orgSlug') orgSlug: string,
    @Param('broadcastId') broadcastId: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveArchiveHlsImpl(orgSlug, '', undefined, broadcastId, wildcard, res);
  }

  /** Архив приватного дефолтного Stream'а орги — см. serveHlsDefault. */
  @Get('v1/public/orgs/:orgSlug/private/:key/broadcasts/:broadcastId/recording/hls/*')
  async serveHlsDefaultPrivate(
    @Param('orgSlug') orgSlug: string,
    @Param('key') key: string,
    @Param('broadcastId') broadcastId: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveArchiveHlsImpl(orgSlug, '', key, broadcastId, wildcard, res);
  }

  /**
   * Реализация archive HLS-сервинга поверх S3, гибридная:
   *
   *  - `.m3u8`-плейлисты (крошечный текст) ПРОКСИРУЮТСЯ через API. Это не
   *    оптимизационный компромисс, а условие работоспособности: hls.js
   *    резолвит относительные URI плейлиста против ФИНАЛЬНОГО URL ответа
   *    (`xhr.responseURL`). Если бы плейлист отдавался 302-редиректом на S3,
   *    `download.mp4` резолвился бы в S3-адрес БЕЗ подписи → 403 на каждый
   *    кусок приватного бакета. Прокси же оставляет базой API-URL, и каждый
   *    кусок приходит сюда за собственным свежеподписанным редиректом.
   *  - Для пилота меняем только медиаплейлист. На общем CDN у каждого
   *    фрагмента свой URL. Так live не зависит от настроек Range или токенов.
   *    При промахе кэша источник проверяет доступ снова.
   *  - Сам MP4, включая запросы Range по старым плейлистам, остаётся на S3.
   */
  private async serveArchiveHlsImpl(
    orgSlug: string,
    streamSlug: string,
    pathKey: string | undefined,
    broadcastId: string,
    wildcard: string,
    res: Response,
  ) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: {
        id: broadcastId,
        stream: { slug: streamSlug, org: { slug: orgSlug, isActive: true } },
      },
      select: { id: true, endedAt: true, stream: { select: { isPublic: true, previewKey: true } } },
    });
    if (!broadcast || !canServeMedia(broadcast.stream, pathKey)) {
      res.status(404).json({ message: 'Broadcast not found' });
      return;
    }

    let relativePath = decodeURIComponent(wildcard ?? '');
    relativePath = relativePath.split('?')[0];

    if (!relativePath) {
      res.status(400).json({ message: 'File path required' });
      return;
    }

    if (!relativePath.endsWith('.m3u8') && !relativePath.endsWith('.ts') && !relativePath.endsWith('.mp4')) {
      res.status(403).json({ message: 'Forbidden file type' });
      return;
    }
    if (relativePath.includes('..')) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }

    const recording = await this.recording.getReadyRecording(broadcastId);
    const key = `${recording.keyPrefix}/${relativePath}`;

    if (relativePath.endsWith('.m3u8')) {
      let body: string;
      try {
        body = await this.s3.getObjectText(key);
      } catch {
        res.status(404).json({ message: 'Playlist not found' });
        return;
      }
      let cdn: string | undefined;
      // HLS не наследует query у относительных URI. При повторе передаём выбор явно.
      const direct = res.req.query?.delivery === 's3' || res.req.headers['x-archive-cdn-bypass'] === '1';
      if (direct && relativePath === 'master.m3u8' && broadcast.stream.isPublic) {
        body = body.replace(/^vod\.m3u8$/m, 'vod.m3u8?delivery=s3');
      } else if (!direct && relativePath === VOD_PLAYLIST && broadcast.stream.isPublic &&
        broadcast.endedAt && recording.expiresAt === null) {
        cdn = await this.archiveCdn.playlist({
          broadcastId, key: recording.keyPrefix + '/' + DOWNLOAD_FILE, fileSize: recording.fileSize,
        }, body);
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', cdn ? 'private, no-store' : 'no-cache');
      if (cdn) {
        // Тысячи абсолютных адресов заметно увеличивают размер длинного VOD.
        res.vary('Accept-Encoding');
        if (res.req.acceptsEncodings('gzip', 'identity') === 'gzip') {
          const compressed = await gzipPlaylist(cdn);
          res.setHeader('Content-Encoding', 'gzip');
          res.send(compressed);
          return;
        }
      }
      res.send(cdn ?? body);
      return;
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, await this.s3.getPresignedUrl(key));
  }

  // ─────────── live HLS ───────────
  // HLS-output лежит под /hls/live/<orgSlug>/<streamSlug>/... (соответствует
  // MediaMTX path 'live/<orgSlug>/<streamSlug>').

  /**
   * Публичный адрес эфира. `?key=` здесь намеренно не читается: у приватного
   * Stream'а этот адрес закрыт всегда, с любым query.
   */
  @Get('v1/public/orgs/:orgSlug/streams/:streamSlug/live/hls/*')
  async serveLiveHlsNamed(
    @Param('orgSlug') orgSlug: string,
    @Param('streamSlug') streamSlug: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    this.logger.debug(`serveLiveHlsNamed: orgSlug=${orgSlug} streamSlug=${streamSlug} wildcard=${JSON.stringify(wildcard)} originalUrl=${res.req.originalUrl}`);
    await this.serveLiveHlsImpl(orgSlug, streamSlug, undefined, wildcard, res);
  }

  /** Публичный эфир существующего legacy-потока с пустым slug. */
  @Get('v1/public/orgs/:orgSlug/live/hls/*')
  async serveLiveHlsLegacy(
    @Param('orgSlug') orgSlug: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveLiveHlsImpl(orgSlug, '', undefined, wildcard, res);
  }

  /** Эфир приватного Stream'а — только по адресу с текущим ключом. */
  @Get('v1/public/orgs/:orgSlug/streams/:streamSlug/private/:key/live/hls/*')
  async serveLiveHlsPrivate(
    @Param('orgSlug') orgSlug: string,
    @Param('streamSlug') streamSlug: string,
    @Param('key') key: string,
    @Param('0') wildcard: string,
    @Res() res: Response,
  ) {
    await this.serveLiveHlsImpl(orgSlug, streamSlug, key, wildcard, res);
  }

  /**
   * Реализация live HLS-проксирования с диска.
   *
   * liveDir = /hls/live/<orgSlug>/<streamSlug>. Внутри — файлы по правилам
   * FFmpeg/HLS: master.m3u8 + сегменты. Каталог на диске один на оба адреса —
   * режим доступа решает, какой из них сейчас открыт.
   */
  private async serveLiveHlsImpl(
    orgSlug: string,
    streamSlug: string,
    pathKey: string | undefined,
    wildcard: string,
    res: Response,
  ) {
    const visibility = await this.liveAccess.get(orgSlug, streamSlug);
    if (!visibility || !canServeMedia(visibility, pathKey)) {
      res.status(404).json({ message: 'Stream not found' });
      return;
    }

    const liveDir = path.resolve(path.join(HLS_LIVE_ROOT, orgSlug, streamSlug));

    let relativePath = decodeURIComponent(wildcard ?? '');
    relativePath = relativePath.split('?')[0];

    if (!relativePath) {
      res.status(400).json({ message: 'File path required' });
      return;
    }

    if (streamSlug === '' && !LEGACY_LIVE_FILE.test(relativePath)) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }

    if (!relativePath.endsWith('.m3u8') && !relativePath.endsWith('.ts') && !relativePath.endsWith('.mp4')) {
      res.status(403).json({ message: 'Forbidden file type' });
      return;
    }

    const resolved = path.resolve(liveDir, relativePath);
    if (resolved !== liveDir && !resolved.startsWith(liveDir + path.sep)) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }

    if (!fs.existsSync(resolved)) {
      res.status(404).json({ message: 'File not found' });
      return;
    }

    if (relativePath.endsWith('.m3u8')) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    } else if (relativePath.endsWith('.mp4')) {
      res.setHeader('Content-Type', 'video/mp4');
    } else {
      res.setHeader('Content-Type', 'video/mp2t');
    }
    // Live HLS-сегменты ротируются — кэш на промежуточных прокси (включая
    // Next.js fetch-cache) приводит к 404 на удалённые segs и наоборот к
    // отдаче несвежего manifest. no-store + revalidate отключают любой кэш.
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const stat = fs.statSync(resolved);
    const fileSize = stat.size;
    const range = res.req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', end - start + 1);
      fs.createReadStream(resolved, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', fileSize);
      fs.createReadStream(resolved).pipe(res);
    }
  }

  @Get('v1/org/broadcasts/:broadcastId/recording/download')
  @ManageStream('broadcast')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async downloadRecording(
    @StreamOperator() user: StreamOperator,
    @Param('broadcastId') broadcastId: string,
    @Res() res: Response,
  ) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id: broadcastId, stream: managedStreamFilter(user.orgId!, user.executorAccountId) },
    });
    if (!broadcast) {
      res.status(404).json({ message: 'Broadcast not found' });
      return;
    }

    const keyPrefix = await this.recording.getRecordingKeyPrefix(broadcastId, 1);
    const key = `${keyPrefix}/${DOWNLOAD_FILE}`;
    const fileName = `${broadcast.title.replace(/[^a-zA-Z0-9а-яА-ЯёЁ\s_-]/g, '')}.mp4`;

    const url = await this.s3.getPresignedUrl(key, {
      responseContentDisposition: `attachment; filename="${encodeURIComponent(fileName)}"`,
    });
    res.redirect(302, url);
  }
}
