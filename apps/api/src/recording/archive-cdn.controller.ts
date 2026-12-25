import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { canServeMedia } from '../stream/stream-access';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService, archiveKeyMatches, closedRange, objectVersion } from './archive-cdn.service';
import { DOWNLOAD_FILE } from './hls-vod';

// Размер блока на ресурсе Timeweb. Зритель может запросить несколько блоков за раз.
const BLOCK_SIZE = 1024 * 1024;
const ORIGIN_TIMEOUT_MS = 10_000;
const PREFIX = 'v1/internal/archive-cdn';

/** Не завершаем ответ заданной длины до подтверждения конца потока S3. */
async function* checkedBody(source: AsyncIterable<Buffer>, remaining: number) {
  let last: Buffer;
  for await (const chunk of source) {
    if (!chunk.length) continue;
    remaining -= chunk.length;
    if (remaining < 0) throw new Error('Лишние байты в блоке S3');
    if (remaining > 0) yield chunk;
    else last = chunk;
  }
  if (remaining !== 0) throw new Error('Неполный блок S3');
  yield last;
}

/** Доступен через отдельный origin-хост. Публичный сайт этот путь не проксирует. */
@Controller(PREFIX)
export class ArchiveCdnController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cdn: ArchiveCdnService,
    private readonly s3: S3Service,
    private readonly metrics: ArchiveCdnMetrics,
  ) {}

  @Get(':broadcastId/:version/download.mp4')
  async serve(
    @Param('broadcastId') broadcastId: string,
    @Param('version') version: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    if (!this.cdn.acceptsOrigin(req.headers['x-archive-origin'])) return res.status(403).end();
    if (!this.cdn.includes(broadcastId) || !/^[A-Za-z0-9_-]{4,174}$/.test(version) ||
      req.originalUrl !== `/${PREFIX}/${broadcastId}/${version}/${DOWNLOAD_FILE}`) return res.status(404).end();

    // Express вызывает GET-обработчик и для HEAD.
    const head = req.method === 'HEAD';
    const range = closedRange(req.headers.range);
    if (!head && (!range || range.end - range.start >= BLOCK_SIZE)) return res.status(400).end();

    const stop = !head && this.metrics.blocks.startTimer();
    const controller = new AbortController();
    // Успешный ответ тоже вызывает close до разрешения Promise от pipeline.
    const abort = () => { if (!res.writableFinished) controller.abort(); };
    const timer = setTimeout(abort, ORIGIN_TIMEOUT_MS);
    res.once('close', abort);
    try {
      const row = await this.prisma.recording.findFirst({
        where: {
          broadcastId, slotIndex: 1, status: 'ready', expiresAt: null, manifestPath: { not: null },
          broadcast: { endedAt: { not: null }, stream: { isPublic: true, org: { isActive: true } } },
        },
        select: {
          manifestPath: true, fileSize: true,
          broadcast: { select: { stream: { select: { isPublic: true } } } },
        },
      });
      if (!row || !canServeMedia({ ...row.broadcast.stream, previewKey: null }, undefined) ||
        !row.manifestPath.endsWith('/master.m3u8')) return res.status(404).end();
      const key = posix.dirname(row.manifestPath) + '/' + DOWNLOAD_FILE;
      if (!archiveKeyMatches(key, broadcastId)) return res.status(404).end();
      const { signal } = controller;
      signal.throwIfAborted();
      const { size, etag } = await this.cdn.metadata(key, 'origin', signal);
      if (objectVersion(etag) !== version) return res.status(404).end();
      if (!Number.isSafeInteger(size) || size <= 0 || BigInt(size) !== row.fileSize) return res.status(502).end();

      const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4', ETag: etag };
      if (head) return res.status(200).set(headers).set('Content-Length', String(size)).end();
      if (range.start >= size) return res.status(416).set('Content-Range', `bytes */${size}`).end();

      const end = Math.min(range.end, size - 1);
      const length = end - range.start + 1;
      const contentRange = `bytes ${range.start}-${end}/${size}`;
      const object = await this.s3.openObjectRange(key, range.start, end, etag, signal);
      const body = object.Body;
      if (!(body instanceof Readable)) return res.status(502).end();
      if (object.$metadata?.httpStatusCode !== 206 || object.ContentRange !== contentRange ||
        object.ETag !== etag || object.ContentLength !== length || object.ContentEncoding) {
        body.destroy();
        return res.status(502).end();
      }
      // TTL блока задаёт CDN. Не наследуем immutable и прочие заголовки бакета.
      res.removeHeader('Cache-Control');
      res.status(206).set(headers).set({ 'Content-Range': contentRange, 'Content-Length': String(length) });
      await pipeline(body, source => checkedBody(source, length), res, { signal });
      this.metrics.bytes.inc(length);
    } catch (error) {
      if (res.destroyed || res.headersSent) return res.destroy();
      const status = error?.$metadata?.httpStatusCode;
      res.status([403, 404, 412].includes(status) ? 404 : 502).end();
    } finally {
      clearTimeout(timer);
      res.off('close', abort);
      if (stop) stop({ result: res.writableFinished ? String(res.statusCode) : 'aborted' });
    }
  }
}
