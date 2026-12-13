import { Body, Controller, Headers, Logger, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { statSync } from 'node:fs';
import { StreamService } from '../stream/stream.service';

@Controller('v1/internal/mediamtx')
export class MediamtxWebhookController {
  private readonly logger = new Logger(MediamtxWebhookController.name);

  constructor(private stream: StreamService) {}

  private assertPublishOpen() {
    const marker = process.env.MEDIAMTX_PUBLISH_BLOCK_FILE;
    if (!marker) return;
    try {
      statSync(marker);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    }
    throw new ServiceUnavailableException('Publishing is temporarily unavailable');
  }

  @Post('auth')
  async handleAuth(
    @Body() body: {
      user?: string;
      password?: string;
      ip?: string;
      action?: string;
      path?: string;
      protocol?: string;
      query?: string;
    },
  ) {
    // Смотрят эфир только через HLS, который отдаёт API: там проверяется
    // приватность, там лимиты nginx. Прямое чтение из MediaMTX по открытым
    // наружу ингест-портам (`rtmp://<хост>:1935/live/<org>/<stream>`,
    // `srt://…?streamid=read:…`) обходило бы и то, и другое — сырой поток
    // любого эфира, приватного в том числе, без ключа.
    //
    // Единственный законный читатель — FFmpeg из on-ready.sh, он тянет
    // `rtsp://localhost:8554` внутри контейнера mediamtx. RTSP на хост не
    // опубликован (см. ports в docker-compose.yml), поэтому RTSP-чтение здесь
    // по определению внутреннее.
    if (body.action === 'read' || body.action === 'playback') {
      if (body.action === 'read' && body.protocol === 'rtsp') return { ok: true };
      this.logger.warn(`Read rejected: ${body.protocol} "${body.path}" from ${body.ip}`);
      throw new UnauthorizedException('Reading is not allowed');
    }

    if (body.action !== 'publish') return { ok: true };

    this.assertPublishOpen();
    if (body.protocol === 'srt') return { ok: true };

    const segments = body.path?.match(/^live\/(.+)$/)?.[1]?.split('/').filter((s) => s.length > 0);
    if (!segments || segments.length === 0) {
      this.logger.warn(`Auth rejected: invalid path "${body.path}" from ${body.ip}`);
      throw new UnauthorizedException('Invalid path');
    }
    const orgSlug = segments[0];
    const streamSlug = segments.slice(1).join('/');

    const params = new URLSearchParams(body.query ?? '');
    // vMix строит адрес как URL + "/" + <Stream Name or Key>: при пустом поле ключа
    // к query приклеивается хвостовой "/" — не считаем его частью ключа.
    const key = (params.get('key') || body.password)?.replace(/\/+$/, '');
    const pathLabel = `"${orgSlug}/${streamSlug}"`;
    if (!key) {
      this.logger.warn(`RTMP auth rejected for ${pathLabel}: no key (${body.ip})`);
      throw new UnauthorizedException('No key provided');
    }

    const valid = await this.stream.verifyIngestKey(orgSlug, streamSlug, key);
    if (!valid) {
      this.logger.warn(`RTMP auth rejected for ${pathLabel}: invalid key (${body.ip})`);
      throw new UnauthorizedException('Invalid key');
    }

    this.assertPublishOpen();
    this.logger.log(`RTMP auth accepted for ${pathLabel} (${body.ip})`);
    return { ok: true };
  }

  @Post('restore-paths')
  async restorePaths(@Headers('authorization') auth?: string) {
    const secret = process.env.MEDIAMTX_WEBHOOK_SECRET;
    if (!process.env.MEDIAMTX_PUBLISH_BLOCK_FILE || !secret || auth !== `Bearer ${secret}`) {
      throw new UnauthorizedException();
    }
    await this.stream.restoreMediaPaths();
    return { ok: true };
  }

  @Post('webhook')
  async handleWebhook(
    @Headers('authorization') auth: string,
    @Body() body: { action: string; path: string },
  ) {
    const secret = process.env.MEDIAMTX_WEBHOOK_SECRET;
    if (secret && auth !== `Bearer ${secret}`) {
      throw new UnauthorizedException();
    }

    if (body.action === 'publish' || body.action === 'unpublish') {
      await this.stream.handleWebhook(body.path, body.action);
    }

    return { ok: true };
  }
}
