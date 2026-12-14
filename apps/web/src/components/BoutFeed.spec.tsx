import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, type ApiSchemas } from '@/lib/api';
import { BoutFeed } from './BoutFeed';

jest.mock('next/link', () => 'a');
jest.mock('./BoutFeedControls', () => ({ BoutFeedControls: () => null }));
jest.mock('./Chat', () => ({ Chat: () => <input aria-label="Сообщение" /> }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('hls.js', () => ({ isSupported: () => false }));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: mockUpdates }),
}));

type Bout = ApiSchemas['BoutCardDto'];
const mockUpdates = new Map<string, Bout>();
const live: Bout = {
  id: 'one', status: 'live', revision: 1, startedAt: '2026-12-14T04:00:00Z', endedAt: null,
  hlsUrl: '/api/v1/public/orgs/demo/streams/mat/live/hls/master.m3u8', quad: 1, thumbnailUrl: '/live.jpg',
  venueId: 'mat', venueNumber: 1, redScore: 0, blueScore: 0, redAthlete: null, blueAthlete: null,
  scheduledAt: null, sequence: null, weightClass: null, liked: false, likeCount: 0, recentActions: [], recording: null,
};
const finished: Bout = {
  ...live, status: 'finished', revision: 2, endedAt: '2026-12-14T04:02:00Z', redScore: 7, blueScore: 2,
};
const clip = { hlsUrl: '/one/vod.m3u8', quad: 4 };
const url = '/v1/public/events/cup';
const lookup = url + '/bouts?boutId=one&limit=1';

class Video extends EventTarget {
  src = '';
  muted = false;
  readyState = 2;
  videoWidth = 1280;
  videoHeight = 720;
  play = jest.fn(async () => {});
  pause = jest.fn();
  canPlayType = () => 'probably';
  removeAttribute = jest.fn();
  load = jest.fn();
}

let tree: ReactTestRenderer;
let client: QueryClient;
let swipe: (id: string, ratio?: number) => void;
let videos: Video[];
const drawImage = jest.fn();
const loadCard = jest.fn();
const page = () => <QueryClientProvider client={client}><BoutFeed eventId="cup" incomingQuery="" /></QueryClientProvider>;

async function advance(ms = 20) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

async function mount(...items: Bout[]) {
  jest.spyOn(api, 'get').mockImplementation(async (path, options) => {
    if (path === url) return { venues: [{ ...live, liveBout: live, id: 'mat' }] };
    if (path === url + '/bouts') return { items, nextCursor: null };
    if (path === lookup) return loadCard(options?.signal);
    throw new Error(path);
  });
  act(() => {
    tree = create(page(), {
      createNodeMock({ type, props }) {
        if (type === 'video') {
          const video = new Video();
          videos.push(video);
          return video;
        }
        if (type === 'canvas') return { width: 640, height: 360, getContext: () => ({ drawImage }) };
        if (props.role === 'region') return { querySelectorAll: () => [] };
        return null;
      },
    });
  });
  await advance();
  await advance();
}

function update(bout: Bout) {
  mockUpdates.set(bout.id, bout);
  act(() => tree.update(page()));
}

function hideTab(hidden: boolean) {
  act(() => {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse(finished.endedAt!) });
  environmentManager.setIsServer(() => false);
  Object.assign(globalThis, {
    window: globalThis,
    document: Object.assign(new EventTarget(), { hidden: false }),
    IntersectionObserver: class {
      constructor(callback: (entries: { target: { dataset: { boutId: string } }; intersectionRatio: number }[]) => void) {
        swipe = (boutId, intersectionRatio = 1) => act(() => callback([{
          target: { dataset: { boutId } }, intersectionRatio,
        }]));
      }
      disconnect() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16),
    cancelAnimationFrame: clearTimeout,
  });
  client = new QueryClient();
  videos = [];
  drawImage.mockClear();
  loadCard.mockReset();
  mockUpdates.clear();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  environmentManager.setIsServer(() => true);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('сменяет эфир на итог и запись той же схватки без обновления страниц ленты', async () => {
  loadCard.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [{ ...finished, endedAt: live.startedAt, recording: clip }] })
    .mockResolvedValueOnce({ items: [{ ...finished, recording: clip }] });
  await mount(live);
  expect(videos[0].src).toBe(live.hlsUrl);
  update(finished);
  expect(videos[0].load).toHaveBeenCalled();
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(tree.root.findByProps({ type: 'button', 'aria-label': 'Чат ковра' }).props.disabled).toBe(true);
  expect(tree.root.findAllByType('span').map(node => node.children.join(''))).toEqual(expect.arrayContaining(['7', '2']));
  await advance(10_100);
  expect(videos).toHaveLength(1);
  await advance(10_100);
  expect(videos[1].src).toBe(clip.hlsUrl);
  await advance();
  expect(drawImage).toHaveBeenCalledWith(videos[1], 640, 360, 640, 360, 0, 0, 640, 360);
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 7 : 2' })).toBeDefined();
  act(() => tree.root.findByType('video').props.onEnded());
  hideTab(true);
  hideTab(false);
  await advance(60_000);
  expect(videos).toHaveLength(2);
  expect(loadCard).toHaveBeenCalledTimes(3);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url + '/bouts')).toHaveLength(1);
  const replay = tree.root.findByProps({ children: 'Смотреть запись ещё раз' });
  act(() => replay.props.onClick());
  expect(videos[2].src).toBe(clip.hlsUrl);
});

it('отменяет поиск при отмене финиша и отбрасывает старый клип при новом финише', async () => {
  loadCard.mockReturnValue(new Promise(() => {}));
  await mount({ ...finished, recording: clip });
  expect(videos[0].src).toBe(clip.hlsUrl);
  update({ ...live, revision: 3 });
  expect(videos[1].src).toBe(live.hlsUrl);
  update({ ...finished, revision: 4, endedAt: '2026-12-14T04:03:00Z' });
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  update({ ...live, revision: 5 });
  expect(loadCard.mock.calls[0][0].aborted).toBe(true);
  expect(videos[2].src).toBe(live.hlsUrl);
});

it('подгружает только следующую запись без звука, при свайпе передаёт звук и показывает полный кадр', async () => {
  const second = { ...finished, id: 'two', recording: { hlsUrl: '/two/vod.m3u8', quad: null } };
  await mount(live, second, { ...finished, id: 'three', recording: clip });
  expect(videos.map(video => video.muted)).toEqual([true, true]);
  swipe('two', 0.2);
  expect(videos[1].play).not.toHaveBeenCalled();
  act(() => tree.root.findAllByProps({ 'aria-label': 'Включить звук' })[0].props.onClick());
  expect(videos[0].muted).toBe(false);
  swipe('two');
  await advance();
  expect(videos[0].load).toHaveBeenCalled();
  expect(videos[1].play).toHaveBeenCalled();
  expect(videos[1].muted).toBe(false);
  expect(videos[2].muted).toBe(true);
  expect(drawImage).toHaveBeenCalledWith(videos[1], 0, 0, 1280, 720, 0, 0, 640, 360);
  hideTab(true);
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(videos[1].muted).toBe(true);
  expect(videos[1].pause).toHaveBeenCalled();
  hideTab(false);
  expect(videos[1].muted).toBe(false);
  expect(videos[1].load).not.toHaveBeenCalled();
});

it('сохраняет открытый чат с черновиком, когда зритель сворачивает вкладку', async () => {
  await mount(live);
  act(() => tree.root.findByProps({ type: 'button', 'aria-label': 'Чат ковра' }).props.onClick());
  const input = tree.root.findByType('input');
  hideTab(true);
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  hideTab(false);
  expect(tree.root.findByType('input')).toBe(input);
});

it('отменяет поиск записи в фоне и учитывает новый ответ ленты без клипа', async () => {
  loadCard.mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ items: [{ ...finished, recording: clip }] });
  await mount(live);
  update(finished);
  hideTab(true);
  expect(loadCard.mock.calls[0][0].aborted).toBe(true);
  await advance(30_000);
  expect(loadCard).toHaveBeenCalledTimes(1);
  hideTab(false);
  await advance();
  expect(videos.at(-1)?.src).toBe(clip.hlsUrl);
  jest.mocked(api.get).mockResolvedValue({ items: [finished], nextCursor: null });
  await act(async () => { await client.refetchQueries({ queryKey: ['public-bouts'] }); });
  await advance();
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  expect(loadCard).toHaveBeenCalledTimes(2);
});

it('не опрашивает архив без записи после 48 часов, в том числе при повторном свайпе', async () => {
  jest.setSystemTime(Date.parse(finished.endedAt!) + 48 * 60 * 60_000);
  await mount(finished, { ...finished, id: 'two' });
  swipe('two');
  swipe('one');
  await advance(65_000);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path.includes('boutId='))).toHaveLength(0);
});

it('проверяет позднюю запись раз в минуту и прекращает запросы после свайпа на итог без старта', async () => {
  jest.setSystemTime(Date.parse(finished.endedAt!) + 6 * 60_000);
  loadCard.mockResolvedValue({ items: [finished] });
  await mount(finished, { ...finished, id: 'two', startedAt: null });
  await advance(59_000);
  expect(loadCard).not.toHaveBeenCalled();
  await advance(1_000);
  expect(loadCard).toHaveBeenCalledTimes(1);
  swipe('two');
  swipe('one');
  await advance();
  expect(loadCard).toHaveBeenCalledTimes(1);
  swipe('two');
  await advance(120_000);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path.includes('boutId='))).toHaveLength(1);
  expect(videos).toHaveLength(0);
});

it('при ошибке записи оставляет итог без автоматического перезапуска и без эфира ковра', async () => {
  await mount({ ...finished, recording: clip });
  act(() => tree.root.findByType('video').props.onError());
  await advance(30_000);
  expect(videos).toHaveLength(1);
  expect(tree.root.findByType('h2').children).toEqual(['Табло']);
  expect(tree.root.findByProps({ 'aria-label': 'На весь экран' }).props.disabled).toBe(true);
  act(() => tree.root.findByProps({ children: 'Повторить загрузку записи' }).props.onClick());
  expect(videos[1].src).toBe(clip.hlsUrl);
});
