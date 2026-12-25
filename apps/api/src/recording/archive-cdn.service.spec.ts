import { Registry } from 'prom-client';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService } from './archive-cdn.service';
import { buildByteRangeVodPlaylist } from './hls-vod';

const env = {
  LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru/',
  ARCHIVE_CDN_BROADCASTS: 'b2, b1',
  ARCHIVE_CDN_SIGNING_KEY: 'only-a-test-key-never-use-this-value',
};
const key = 'archive/club/mat/b1/download.mp4';
const file = { key, broadcastId: 'b1', fileSize: 3858898625n };
const getObjectMetadata = jest.fn();
const vod = buildByteRangeVodPlaylist('download.mp4', 1248, [
  { offset: 1248, length: 16715, duration: 6.006 },
  { offset: 3858898620, length: 5, duration: 9.5 },
], Date.UTC(2026, 11, 25));

function setup(overrides: NodeJS.ProcessEnv = {}) {
  jest.replaceProperty(process, 'env', { ...process.env, ...env, ...overrides });
  getObjectMetadata.mockReset().mockResolvedValue({ size: Number(file.fileSize), etag: '"object-1"' });
  return new ArchiveCdnService({ getObjectMetadata } as any, new ArchiveCdnMetrics(new Registry()));
}

afterEach(() => jest.restoreAllMocks());

it('не меняет таймкод и длительности, подписывает только объявленные фрагменты', async () => {
  const cdn = setup();
  const result = await cdn.playlist(file, vod);
  expect(result).toContain('#EXT-X-PROGRAM-DATE-TIME:2026-12-25T00:00:00.000Z\n#EXTINF:6.006,');
  expect(result).toContain('#EXTINF:9.500,\nhttps://test.cdn.twcstorage.ru/vod/v1/b1/Im9iamVjdC0xIg/3858898620-3858898624/');
  expect(result).not.toContain('download.mp4');
  expect(result).not.toContain(env.ARCHIVE_CDN_SIGNING_KEY);
  expect(getObjectMetadata).toHaveBeenCalledTimes(1);
  const signature = result.match(/1248-17962\/([\w-]+)\.m4s/)[1];
  expect(cdn.verify('b1', 'Im9iamVjdC0xIg', '1248-17962', signature))
    .toEqual({ start: 1248, end: 17962, etag: '"object-1"' });
  expect(cdn.verify('b2', 'Im9iamVjdC0xIg', '1248-17962', signature)).toBeUndefined();
  expect(setup({ ARCHIVE_CDN_BROADCASTS: '' }).verify('b1', 'Im9iamVjdC0xIg', '1248-17962', signature))
    .toBeUndefined();
});

it.each([
  { LIVE_HLS_CDN_ORIGIN: '' },
  { LIVE_HLS_CDN_ORIGIN: 'http://test.cdn.twcstorage.ru' },
  { LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru/path' },
  { LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru?key=abc' },
  { LIVE_HLS_CDN_ORIGIN: 'https://test.cdn.twcstorage.ru.example.org' },
  { LIVE_HLS_CDN_ORIGIN: 'https://hls-origin.liga-live.ru' },
  { LIVE_HLS_CDN_ORIGIN: 'https://user@test.cdn.twcstorage.ru' },
  { ARCHIVE_CDN_BROADCASTS: '' },
  { ARCHIVE_CDN_BROADCASTS: '*' },
  { ARCHIVE_CDN_BROADCASTS: 'b1,*' },
  { ARCHIVE_CDN_BROADCASTS: 'b12' },
  { ARCHIVE_CDN_SIGNING_KEY: '' },
  { ARCHIVE_CDN_SIGNING_KEY: 'short' },
])('без домена эфиров, ключа или явного выбора записи оставляет S3, случай %#', async (overrides) => {
  await expect(setup(overrides).playlist(file, vod)).resolves.toBeUndefined();
  expect(getObjectMetadata).not.toHaveBeenCalled();
});

it('отклоняет чужой каталог, старый путь без slug поддерживается', async () => {
  const cdn = setup();
  await expect(cdn.playlist({ ...file, key: 'archive/club/b2/download.mp4' }, vod)).rejects.toMatchObject({ status: 404 });
  expect(getObjectMetadata).not.toHaveBeenCalled();
  await expect(cdn.playlist({ ...file, key: 'archive/club/b1/download.mp4' }, vod)).resolves.toContain('/vod/v1/b1/');
});

it.each([
  '', '#EXTM3U\nslot-1/index.m3u8\n', vod.replace('#EXT-X-ENDLIST', ''),
  vod.replace('download.mp4', 'other.mp4'), vod.replace('1248@0', '1248@1'),
  vod.replace('16715@1248', '0@1248'), vod.replace('16715@1248', '16777217@1248'),
  vod.replace('16715@1248', '3@1'), vod.replace('16715@1248', '16715'),
  vod.replace('5@3858898620', '6@3858898620'), vod.replace('5@3858898620', '2@9007199254740992'),
  vod.replace('5@3858898620', '2@17962'), vod.replace('5@3858898620\ndownload.mp4', '5@3858898620\n../x.mp4'),
])('не делает HEAD и оставляет весь плейлист на S3 при неподходящем формате, случай %#', async body => {
  await expect(setup().playlist(file, body)).resolves.toBeUndefined();
  expect(getObjectMetadata).not.toHaveBeenCalled();
});

it.each([403, 404, 412, 400])('не продолжает выдачу после постоянной ошибки HEAD %i', async status => {
  const cdn = setup();
  getObjectMetadata.mockRejectedValueOnce({ $metadata: { httpStatusCode: status } });
  await expect(cdn.playlist(file, vod)).rejects.toMatchObject({ status: status === 400 ? 502 : 404 });
});

it('не подписывает изменившийся объект, при временном сбое или слабом ETag оставляет S3', async () => {
  const cdn = setup();
  getObjectMetadata
    .mockResolvedValueOnce({ size: 12, etag: '"short"' })
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockRejectedValueOnce({ $metadata: { httpStatusCode: 503 } })
    .mockResolvedValueOnce({ size: Number(file.fileSize), etag: 'W/"weak"' });
  await expect(cdn.playlist(file, vod)).rejects.toMatchObject({ status: 502 });
  for (let i = 0; i < 3; i++) await expect(cdn.playlist(file, vod)).resolves.toBeUndefined();
});
