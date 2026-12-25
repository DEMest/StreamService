import { Registry } from 'prom-client';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService } from './archive-cdn.service';

const env = {
  ARCHIVE_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru',
  ARCHIVE_CDN_BROADCASTS: 'b2, b1',
  ARCHIVE_CDN_SIGNING_KEY: 'test-signing-key-only',
  ARCHIVE_CDN_ORIGIN_SECRET: 'test-origin-secret-only',
};
const key = 'archive/club/mat/b1/download.mp4';
const file = { key, broadcastId: 'b1', fileSize: 3858898625n };
const getObjectMetadata = jest.fn();

function setup(overrides: NodeJS.ProcessEnv = {}) {
  jest.replaceProperty(process, 'env', { ...process.env, ...env, ...overrides });
  getObjectMetadata.mockReset().mockResolvedValue({ size: Number(file.fileSize), etag: '"object-1"' });
  return new ArchiveCdnService({ getObjectMetadata } as any, new ArchiveCdnMetrics(new Registry()));
}

afterEach(() => jest.restoreAllMocks());

it('Timeweb Secure token привязан к пути и версии, истекает через 30 секунд', async () => {
  const cdn = setup();
  jest.spyOn(Date, 'now').mockReturnValue(1800000000999);
  const target = env.ARCHIVE_CDN_ORIGIN + '/md5(L9vNXpn19AcTfSvtamreyA,1800000030)/vod/v1/b1/Im9iamVjdC0xIg/download.mp4';
  await expect(cdn.redirect(file, { range: 'bytes=0-1247' })).resolves.toBe(target);
  await expect(cdn.redirect(file, { range: 'bytes=3858898624-3858898624' })).resolves.toBe(target);
  getObjectMetadata.mockResolvedValueOnce({ size: Number(file.fileSize), etag: '"new-2"' });
  await expect(cdn.redirect(file, { range: 'bytes=0-1247' })).resolves.not.toBe(target);
  expect(getObjectMetadata).toHaveBeenCalledWith(key, expect.any(AbortSignal));
});

it.each([
  { ARCHIVE_CDN_ORIGIN: '' },
  { ARCHIVE_CDN_ORIGIN: 'http://test.cdn.twcstorage.ru' },
  { ARCHIVE_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru/extra' },
  { ARCHIVE_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru.example.org' },
  { ARCHIVE_CDN_ORIGIN: 'https://vod-origin.liga-live.ru' },
  { LIVE_HLS_CDN_ORIGIN: env.ARCHIVE_CDN_ORIGIN + '/' },
  { LIVE_HLS_CDN_ORIGIN: 'https://TEST.cdn.twcstorage.ru:443' },
  { LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru.' },
  { ARCHIVE_CDN_BROADCASTS: '' },
  { ARCHIVE_CDN_BROADCASTS: '*' },
  { ARCHIVE_CDN_BROADCASTS: 'b1,*' },
  { ARCHIVE_CDN_BROADCASTS: 'b12' },
  { ARCHIVE_CDN_SIGNING_KEY: '' },
  { ARCHIVE_CDN_ORIGIN_SECRET: '' },
  { ARCHIVE_CDN_ORIGIN_SECRET: env.ARCHIVE_CDN_SIGNING_KEY },
])('без независимого ресурса или явного выбора записи оставляет S3, случай %#', async (overrides) => {
  const cdn = setup(overrides);
  await expect(cdn.redirect(file, { range: 'bytes=0-1' })).resolves.toBeUndefined();
  expect(getObjectMetadata).not.toHaveBeenCalled();
});

it('источник закрыт, если пилот выключен, даже при известном секрете', () => {
  const cdn = setup({ ARCHIVE_CDN_BROADCASTS: '' });
  expect(cdn.acceptsOrigin(env.ARCHIVE_CDN_ORIGIN_SECRET)).toBe(false);
  expect(cdn.acceptsOrigin('')).toBe(false);
});

it('отклоняет чужой каталог, старый путь без slug поддерживается', async () => {
  const cdn = setup();
  const headers = { range: 'bytes=0-2' };
  await expect(cdn.redirect({ ...file, key: 'archive/club/b2/download.mp4' }, headers)).rejects.toMatchObject({ status: 404 });
  expect(getObjectMetadata).not.toHaveBeenCalled();
  await expect(cdn.redirect({ ...file, key: 'archive/club/b1/download.mp4' }, headers)).resolves.toContain('/vod/v1/b1/');
});

it.each([
  {}, { range: 'bytes=5-' }, { range: 'bytes=-5' }, { range: 'bytes=0-5,10-12' },
  { range: 'bytes=9-3' }, { range: 'bytes=0-3858898625' }, { range: 'bytes=0-9007199254740992' },
  { range: 'bytes=0-1', 'if-range': '"test"' }, { range: 'bytes=0-1', 'if-none-match': '*' },
  { range: 'bytes=0-1', 'x-archive-cdn-bypass': '1' },
])('не делает HEAD при обходе CDN или неподходящем Range, случай %#', async (headers) => {
  await expect(setup().redirect(file, headers)).resolves.toBeUndefined();
  expect(getObjectMetadata).not.toHaveBeenCalled();
});

it.each([403, 404, 412, 400])('не перенаправляет на S3 после постоянной ошибки HEAD %i', async status => {
  const cdn = setup();
  getObjectMetadata.mockRejectedValueOnce({ $metadata: { httpStatusCode: status } });
  await expect(cdn.redirect(file, { range: 'bytes=0-1' })).rejects.toMatchObject({ status: status === 400 ? 502 : 404 });
});

it('не подписывает изменившийся объект, при временном сбое или слабом ETag оставляет S3', async () => {
  const cdn = setup();
  const run = () => cdn.redirect(file, { range: 'bytes=0-1' });
  getObjectMetadata
    .mockResolvedValueOnce({ size: 12, etag: '"short"' })
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockRejectedValueOnce({ $metadata: { httpStatusCode: 503 } })
    .mockResolvedValueOnce({ size: Number(file.fileSize), etag: 'W/"weak"' });
  await expect(run()).rejects.toMatchObject({ status: 502 });
  await expect(run()).resolves.toBeUndefined();
  await expect(run()).resolves.toBeUndefined();
  await expect(run()).resolves.toBeUndefined();
});
