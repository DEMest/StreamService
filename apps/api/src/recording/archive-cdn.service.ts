import { BadGatewayException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { S3Service } from '../storage/s3.service';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { DOWNLOAD_FILE } from './hls-vod';

const TTL_SECONDS = 30;
const HEAD_TIMEOUT_MS = 500;
const SECRET = /^[A-Za-z0-9_-]{16,128}$/;

function readConfig(env: NodeJS.ProcessEnv) {
  const origin = env.ARCHIVE_CDN_ORIGIN?.trim() ?? '';
  const ids = env.ARCHIVE_CDN_BROADCASTS?.split(',').map(id => id.trim());
  const signingKey = env.ARCHIVE_CDN_SIGNING_KEY ?? '';
  const originSecret = env.ARCHIVE_CDN_ORIGIN_SECRET ?? '';
  const live = env.LIVE_HLS_CDN_ORIGIN?.trim();
  if (!ids?.every(id => /^[A-Za-z0-9_-]{1,64}$/.test(id)) ||
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cdn\.twcstorage\.ru$/.test(origin) ||
    (live && URL.canParse(live) && new URL(live).hostname.replace(/\.$/, '') === new URL(origin).hostname) ||
    !SECRET.test(signingKey) || !SECRET.test(originSecret) || signingKey === originSecret) return;
  return { origin, ids: new Set(ids), signingKey, originSecret };
}

/** Варианты без обеих границ и multipart остаются на обычном маршруте S3. */
export function closedRange(value?: string) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(value ?? '');
  if (!match) return;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end) return { start, end };
}

export function objectVersion(etag?: string): string | undefined {
  if (etag && /^"[!#-~]{1,128}"$/.test(etag)) return Buffer.from(etag).toString('base64url');
}

/** У канала без slug между archive и ID эфира остаётся один каталог. */
export function archiveKeyMatches(key: string, broadcastId: string): boolean {
  const match = /^archive\/(?:[A-Za-z0-9_-]+\/){1,2}([A-Za-z0-9_-]+)\/download\.mp4$/.exec(key);
  return match?.[1] === broadcastId;
}

interface ArchiveFile {
  broadcastId: string;
  key: string;
  fileSize: bigint | null;
}

@Injectable()
export class ArchiveCdnService {
  private readonly config = readConfig(process.env);

  constructor(private readonly s3: S3Service, private readonly metrics: ArchiveCdnMetrics) {}

  acceptsOrigin(secret: string | string[] | undefined): boolean {
    const expected = this.config?.originSecret;
    return !!expected && typeof secret === 'string' && SECRET.test(secret) && secret.length === expected.length &&
      timingSafeEqual(Buffer.from(secret), Buffer.from(expected));
  }

  includes(broadcastId: string): boolean {
    return this.config?.ids.has(broadcastId) ?? false;
  }

  async metadata(key: string, source: 'redirect' | 'origin', signal: AbortSignal) {
    const stop = this.metrics.head.startTimer({ source });
    try {
      return await this.s3.getObjectMetadata(key, signal);
    } finally {
      stop();
    }
  }

  async redirect(file: ArchiveFile, headers: IncomingHttpHeaders): Promise<string | undefined> {
    if (!this.includes(file.broadcastId) || !file.fileSize || headers['x-archive-cdn-bypass'] === '1' ||
      Object.keys(headers).some(name => name.startsWith('if-'))) return;
    const range = closedRange(headers.range);
    if (!range || BigInt(range.end) >= file.fileSize) return;
    if (!archiveKeyMatches(file.key, file.broadcastId)) throw new NotFoundException('Запись недоступна');

    let metadata: Awaited<ReturnType<S3Service['getObjectMetadata']>>;
    try {
      metadata = await this.metadata(file.key, 'redirect', AbortSignal.timeout(HEAD_TIMEOUT_MS));
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode;
      if (status === 404 || status === 403 || status === 412) throw new NotFoundException('Запись недоступна');
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
        throw new BadGatewayException('Не удалось проверить запись');
      }
      // При временном сбое проверки версии оставляем проверенную ссылку S3.
      return;
    }
    if (!Number.isSafeInteger(metadata.size) || BigInt(metadata.size) !== file.fileSize) {
      throw new BadGatewayException('Размер записи не совпадает');
    }
    const version = objectVersion(metadata.etag);
    if (!version) return;
    const path = `/vod/v1/${file.broadcastId}/${version}/${DOWNLOAD_FILE}`;
    const expires = Math.floor(Date.now() / 1000) + TTL_SECONDS;
    // Формат Secure token Timeweb без привязки к IP. Подписывается путь до добавления токена.
    try {
      const token = createHash('md5').update(this.config.signingKey + path + expires).digest('base64url');
      return `${this.config.origin}/md5(${token},${expires})${path}`;
    } catch {
      // Например, системный криптопровайдер не поддерживает формат Timeweb.
      return;
    }
  }
}
