import { api } from '@/lib/api';
import { liveCard, type Recording } from './cards';
import { previewSource } from './Peek';

jest.mock('@/components/MatPlayer', () => 'video');

const stream = liveCard({
  orgName: 'Клуб',
  orgSlug: 'club',
  streamName: 'Основной',
  streamSlug: 'main',
  thumbnailUrl: null,
});
const record: Recording = { ...stream, kind: 'record', id: 'b', startedAt: '2026-01-01T10:00:00Z' };
const signal = new AbortController().signal;
const get = jest.spyOn(api, 'get');
const watch = { streamIsPublic: true, isLive: true, feedMode: 'composite' };

afterEach(() => get.mockReset());
afterAll(() => get.mockRestore());

it.each([
  { ...watch, accessDenied: true },
  { ...watch, streamIsPublic: false },
  { ...watch, isLive: false },
])('не запрашивает видео закрытого или завершившегося эфира', async (row) => {
  get.mockResolvedValueOnce(row);
  await expect(previewSource(stream, signal)).rejects.toThrow();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/public/orgs/club/streams/main', { signal });
});

it('использует выданный сервером адрес эфира и не режет одиночный кадр', async () => {
  get.mockResolvedValueOnce(watch).mockResolvedValueOnce({ hlsUrl: '/live/master.m3u8', feedMode: 'single' });
  await expect(previewSource(stream, signal)).resolves.toEqual({ hlsUrl: '/live/master.m3u8', cameras: 1 });
  expect(get).toHaveBeenLastCalledWith('/v1/public/orgs/club/streams/main/stream', { signal });
});

it('не подставляет соседнюю запись вместо недоступной', async () => {
  get.mockResolvedValueOnce(watch).mockResolvedValueOnce([
    { id: 'a', recording: { status: 'ready' }, hlsUrl: '/a' },
    { id: 'b', recording: { status: 'processing' }, hlsUrl: '/b' },
  ]);
  await expect(previewSource(record, signal)).rejects.toThrow('Запись недоступна');
});

it('не открывает приватный адрес, если видимость изменилась во время загрузки', async () => {
  get
    .mockResolvedValueOnce(watch)
    .mockResolvedValueOnce([
      {
        id: 'b',
        recording: { status: 'ready' },
        hlsUrl: '/api/path/private/key/broadcasts/b/recording/hls/master.m3u8',
      },
    ]);
  await expect(previewSource(record, signal)).rejects.toThrow('Предпросмотр недоступен');
});

it('для старого архива без slug берёт точный адрес нужного выпуска', async () => {
  get.mockResolvedValueOnce([{ id: 'b', recording: { status: 'ready' }, hlsUrl: '/api/path/from-server' }]);
  await expect(previewSource({ ...record, streamSlug: '', mats: 3 }, signal)).resolves.toEqual({
    hlsUrl: '/api/path/from-server',
    cameras: 3,
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/public/orgs/club/broadcasts', { signal });
});
