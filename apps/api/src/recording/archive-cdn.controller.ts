import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { canServeMedia } from '../stream/stream-access';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService, archiveKeyMatches } from './archive-cdn.service';
import { DOWNLOAD_FILE } from './hls-vod';

const ORIGIN_TIMEOUT_MS = 20_000;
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

/** За /vod/v1/ на общем источнике эфиров. На сайте этот путь закрыт. */
@Controller(PREFIX)
export class ArchiveCdnController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cdn: ArchiveCdnService,
    private readonly s3: S3Service,
    private readonly metrics: ArchiveCdnMetrics,
  ) {}

  @Get(':broadcastId/:version/:bounds/:signature.m4s')
  async serve(
    @Param('broadcastId') broadcastId: string,
    @Param('version') version: string,
    @Param('bounds') bounds: string,
    @Param('signature') signature: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.originalUrl !== `/${PREFIX}/${broadcastId}/${version}/${bounds}/${signature}.m4s`) {
      return res.status(404).end();
    }
    const fragment = this.cdn.verify(broadcastId, version, bounds, signature);
    if (!fragment) return res.status(404).end();

    const { start, end, etag } = fragment;
    const head = req.method === 'HEAD';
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
      const size = Number(row.fileSize);
      if (!Number.isSafeInteger(size) || end >= size) return res.status(404).end();
      const length = end - start + 1;
      const headers = { 'Content-Type': 'video/mp4', 'Content-Length': String(length) };
      if (head) {
        const current = await this.cdn.metadata(key, 'origin', signal);
        if (current.etag !== etag || current.size !== size) return res.status(404).end();
        return res.status(200).set(headers).end();
      }
      // IfMatch одновременно проверяет версию и читает диапазон. Второй HEAD не нужен.
      const contentRange = `bytes ${start}-${end}/${size}`;
      const object = await this.s3.openObjectRange(key, start, end, etag, signal);
      const body = object.Body;
      if (!(body instanceof Readable)) return res.status(502).end();
      if (object.$metadata?.httpStatusCode !== 206 || object.ContentRange !== contentRange ||
        object.ETag !== etag || object.ContentLength !== length || object.ContentEncoding) {
        body.destroy();
        return res.status(502).end();
      }
      // На общем ресурсе кэшируется самостоятельный файл. Зритель должен перепроверять его.
      res.status(200).set(headers).set('Cache-Control', 'public, max-age=0, s-maxage=5, must-revalidate');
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
