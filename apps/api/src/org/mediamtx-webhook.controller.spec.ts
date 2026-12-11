import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediamtxWebhookController } from './mediamtx-webhook.controller';

describe('MediamtxWebhookController.handleAuth — чтение потока', () => {
  const stream = { verifyIngestKey: jest.fn(), handleWebhook: jest.fn() };
  const controller = new MediamtxWebhookController(stream as any);

  beforeEach(() => jest.clearAllMocks());

  it('пускает FFmpeg из on-ready.sh: read по RTSP изнутри контейнера', async () => {
    await expect(
      controller.handleAuth({ action: 'read', protocol: 'rtsp', path: 'live/club/court', ip: '127.0.0.1' }),
    ).resolves.toEqual({ ok: true });
  });

  it.each(['rtmp', 'srt', 'webrtc', 'hls'])('не пускает read по %s — ингест-порты открыты наружу', async (protocol) => {
    await expect(
      controller.handleAuth({ action: 'read', protocol, path: 'live/club/court', ip: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('не пускает playback (записи MediaMTX) ни по какому протоколу', async () => {
    await expect(
      controller.handleAuth({ action: 'playback', protocol: 'rtsp', path: 'live/club/court', ip: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('публикация по SRT по-прежнему принимается (passphrase проверяет транспорт)', async () => {
    await expect(
      controller.handleAuth({ action: 'publish', protocol: 'srt', path: 'live/club/court' }),
    ).resolves.toEqual({ ok: true });
  });

  it('публикация по RTMP по-прежнему проверяет ingestKey', async () => {
    stream.verifyIngestKey.mockResolvedValue(true);
    await expect(
      controller.handleAuth({ action: 'publish', protocol: 'rtmp', path: 'live/club/court', query: 'key=abc' }),
    ).resolves.toEqual({ ok: true });
    expect(stream.verifyIngestKey).toHaveBeenCalledWith('club', 'court', 'abc');
  });
});

describe('MediamtxWebhookController — выкатка k3s', () => {
  const stream = { verifyIngestKey: jest.fn(), restoreMediaPaths: jest.fn() };
  const controller = new MediamtxWebhookController(stream as any);
  let directory: string;
  let marker: string;

  beforeEach(() => {
    jest.clearAllMocks();
    directory = mkdtempSync(join(tmpdir(), 'streamservice-ingest-'));
    marker = join(directory, 'blocked');
    jest.replaceProperty(process, 'env', {
      ...process.env,
      MEDIAMTX_PUBLISH_BLOCK_FILE: marker,
      MEDIAMTX_WEBHOOK_SECRET: 'test-secret',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it('блокирует SRT и RTMP при выкатке, сохраняя чтение FFmpeg', async () => {
    const srt = { action: 'publish', protocol: 'srt' };
    await expect(controller.handleAuth(srt)).resolves.toEqual({ ok: true });
    writeFileSync(marker, '');
    await expect(controller.handleAuth(srt)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(controller.handleAuth({ action: 'publish', protocol: 'rtmp' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(controller.handleAuth({ action: 'read', protocol: 'rtsp' })).resolves.toEqual({ ok: true });
    rmSync(marker);
    await expect(controller.handleAuth(srt)).resolves.toEqual({ ok: true });
  });

  it('повторно проверяет блокировку после проверки ingestKey', async () => {
    stream.verifyIngestKey.mockImplementationOnce(async () => {
      writeFileSync(marker, '');
      return true;
    });
    await expect(controller.handleAuth({
      action: 'publish', protocol: 'rtmp', path: 'live/club/court', query: 'key=abc',
    })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('восстанавливает пути только с секретом MediaMTX', async () => {
    await expect(controller.restorePaths()).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.restorePaths('Bearer wrong')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(stream.restoreMediaPaths).not.toHaveBeenCalled();
    await expect(controller.restorePaths('Bearer test-secret')).resolves.toEqual({ ok: true });
    expect(stream.restoreMediaPaths).toHaveBeenCalledTimes(1);
  });
});
