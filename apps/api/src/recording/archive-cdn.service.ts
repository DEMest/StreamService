import { BadGatewayException, Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { S3Service } from '../storage/s3.service';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';

const HEAD_TIMEOUT_MS = 500;
const MAX_FRAGMENT = 16 * 1024 * 1024;
const MAX_SEGMENTS = 12_000;

function readConfig(env: NodeJS.ProcessEnv) {
  const origin = env.LIVE_HLS_CDN_ORIGIN?.trim().replace(/\/$/, '') ?? '';
  const ids = env.ARCHIVE_CDN_BROADCASTS?.split(',').map(id => id.trim());
  const signingKey = env.ARCHIVE_CDN_SIGNING_KEY ?? '';
  if (!ids?.every(id => /^[A-Za-z0-9_-]{1,64}$/.test(id)) ||
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cdn\.twcstorage\.ru$/.test(origin) ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(signingKey)) return;
  return { origin, ids: new Set(ids), signingKey };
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

function validRange(start: number, end: number) {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= 0 && end >= start && end - start < MAX_FRAGMENT;
}

/** Принимаем только формат buildByteRangeVodPlaylist. Никогда не смешиваем два способа выдачи. */
function parseVod(body: string, size: bigint) {
  if (body.length > 1024 * 1024) return;
  const lines = body.trimEnd().split(/\r?\n/);
  if (lines[0] !== '#EXTM3U' || lines[1] !== '#EXT-X-VERSION:7' ||
    !/^#EXT-X-TARGETDURATION:\d+$/.test(lines[2]) || lines[3] !== '#EXT-X-PLAYLIST-TYPE:VOD' ||
    lines[4] !== '#EXT-X-INDEPENDENT-SEGMENTS' || lines.at(-1) !== '#EXT-X-ENDLIST') return;
  const init = /^#EXT-X-MAP:URI="download\.mp4",BYTERANGE="(\d+)@0"$/.exec(lines[5]);
  if (!init) return;
  let previousEnd = Number(init[1]) - 1;
  if (!validRange(0, previousEnd) || BigInt(previousEnd) >= size) return;
  const parts = [{ index: 5, bounds: `0-${previousEnd}` }];
  let i = 6;
  if (/^#EXT-X-PROGRAM-DATE-TIME:[0-9T:Z.-]+$/.test(lines[i])) i++;
  for (; i < lines.length - 1; i += 3) {
    if (parts.length > MAX_SEGMENTS || !/^#EXTINF:\d+\.\d+,$/.test(lines[i]) ||
      lines[i + 2] !== 'download.mp4') return;
    const match = /^#EXT-X-BYTERANGE:(\d+)@(\d+)$/.exec(lines[i + 1]);
    if (!match) return;
    const start = Number(match[2]);
    const end = start + Number(match[1]) - 1;
    if (!validRange(start, end) || start <= previousEnd || BigInt(end) >= size) return;
    parts.push({ index: i + 1, bounds: `${start}-${end}` });
    previousEnd = end;
  }
  if (parts.length > 1) return { lines, parts };
}

@Injectable()
export class ArchiveCdnService {
  private readonly config = readConfig(process.env);

  constructor(private readonly s3: S3Service, private readonly metrics: ArchiveCdnMetrics) {}

  private signature(path: string) {
    return createHmac('sha256', this.config.signingKey).update('/vod/v1/' + path).digest('base64url');
  }

  /** Подпись ограничивает чтение одним фрагментом. Право просмотра источник проверяет заново. */
  verify(broadcastId: string, version: string, bounds: string, signature: string) {
    if (!this.config?.ids.has(broadcastId) || !/^[A-Za-z0-9_-]{4,174}$/.test(version) ||
      !/^[A-Za-z0-9_-]{43}$/.test(signature)) return;
    const match = /^(\d{1,16})-(\d{1,16})$/.exec(bounds);
    if (!match) return;
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!validRange(start, end)) return;
    const expected = this.signature(`${broadcastId}/${version}/${start}-${end}`);
    if (bounds !== `${start}-${end}` || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return;
    const etag = Buffer.from(version, 'base64url').toString();
    if (objectVersion(etag) === version) return { start, end, etag };
  }

  async metadata(key: string, source: 'playlist' | 'origin', signal: AbortSignal) {
    const stop = this.metrics.head.startTimer({ source });
    try {
      return await this.s3.getObjectMetadata(key, signal);
    } finally {
      stop();
    }
  }

  async playlist(file: ArchiveFile, body: string): Promise<string | undefined> {
    if (!this.config?.ids.has(file.broadcastId) || !file.fileSize) return;
    if (!archiveKeyMatches(file.key, file.broadcastId)) throw new NotFoundException('Запись недоступна');
    const vod = parseVod(body, file.fileSize);
    if (!vod) return;

    let metadata: Awaited<ReturnType<S3Service['getObjectMetadata']>>;
    try {
      metadata = await this.metadata(file.key, 'playlist', AbortSignal.timeout(HEAD_TIMEOUT_MS));
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode;
      if (status === 404 || status === 403 || status === 412) throw new NotFoundException('Запись недоступна');
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
        throw new BadGatewayException('Не удалось проверить запись');
      }
      return;
    }
    if (!Number.isSafeInteger(metadata.size) || BigInt(metadata.size) !== file.fileSize) {
      throw new BadGatewayException('Размер записи не совпадает');
    }
    const version = objectVersion(metadata.etag);
    if (!version) return;
    for (const { index, bounds } of vod.parts) {
      const path = `${file.broadcastId}/${version}/${bounds}`;
      const url = `${this.config.origin}/vod/v1/${path}/${this.signature(path)}.m4s`;
      if (index === 5) vod.lines[index] = `#EXT-X-MAP:URI="${url}"`;
      else {
        vod.lines[index] = '';
        vod.lines[index + 1] = url;
      }
    }
    return vod.lines.filter(Boolean).join('\n') + '\n';
  }
}
