import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TournamentMultiview } from './TournamentMultiview';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({
  ArrowsOut: 'svg', CaretLeft: 'svg', SpeakerHigh: 'svg', SpeakerSlash: 'svg', SquaresFour: 'svg',
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: {
      venues: [
        { id: 'a', number: 1, hlsUrl: '/a.m3u8', quad: null },
        { id: 'b', number: 2, hlsUrl: '/b.m3u8', quad: 2 },
      ],
    },
  }),
}));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: [], snapshot: {} }),
}));
jest.mock('hls.js', () => ({ isSupported: () => false }));

// Воспроизводим нативный путь HLS. Сеть и декодер заменены, но выбор источника,
// отрисовка квадранта, звук и повтор подключения проходят через настоящий MatPlayer.
class Video extends EventTarget {
  src = '';
  muted = false;
  readyState = 0;
  videoWidth = 1280;
  videoHeight = 720;
  seekable = { length: 0 };
  currentTime = 0;
  play = jest.fn(async () => {});
  canPlayType = () => 'probably';
  removeAttribute = jest.fn();
  load = jest.fn();
}

let tree: ReactTestRenderer;
let videos: Video[];
const drawImage = jest.fn();

function advance(ms: number) {
  act(() => { jest.advanceTimersByTime(ms); });
}

function click(label: string) {
  act(() => { tree.root.findByProps({ 'aria-label': label }).props.onClick(); });
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(globalThis, {
    window: globalThis,
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16),
    cancelAnimationFrame: clearTimeout,
  });
  videos = [];
  drawImage.mockClear();
  act(() => {
    tree = create(<TournamentMultiview eventId="cup" />, {
      createNodeMock({ type }) {
        if (type === 'video') {
          const video = new Video();
          videos.push(video);
          return video;
        }
        if (type === 'canvas') {
          return { width: 640, height: 360, getContext: () => ({ drawImage }) };
        }
        return null;
      },
    });
  });
});

afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

it('показывает видео только после первого кадра и вырезает нужный квадрант', () => {
  const [, second] = videos;
  expect(second.src).toBe('/b.m3u8');
  expect(second.play).toHaveBeenCalled();
  expect(tree.root.findAllByProps({ 'aria-hidden': true })).toHaveLength(2);
  second.readyState = 2;
  advance(16);
  expect(drawImage).toHaveBeenCalledWith(second, 640, 0, 640, 360, 0, 0, 640, 360);
  expect(tree.root.findAllByProps({ 'aria-hidden': false })).toHaveLength(1);
});

it('переносит звук между коврами без переподключения и разворачивает выбранный ковёр', () => {
  expect(videos.map(v => v.muted)).toEqual([true, true]);
  click('Выбрать ковёр · Ковёр 1');
  expect(videos.map(v => v.muted)).toEqual([false, true]);
  click('Выбрать ковёр · Ковёр 2');
  expect(videos.map(v => v.muted)).toEqual([true, false]);
  click('Развернуть ковёр · Ковёр 2');
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(videos[0].removeAttribute).toHaveBeenCalledWith('src');
  expect(videos[1].load).not.toHaveBeenCalled();
  expect(videos).toHaveLength(2);
});

it('после обрыва заново подключает только пострадавший ковёр и показывает новый кадр', () => {
  videos[0].readyState = 2;
  advance(16);
  act(() => { tree.root.findAllByType('video')[0].props.onError(); });
  expect(videos[0].load).toHaveBeenCalled();
  advance(2999);
  expect(videos).toHaveLength(2);
  advance(1);
  expect(videos.map(v => v.src)).toEqual(['/a.m3u8', '/b.m3u8', '/a.m3u8']);
  expect(videos[1].load).not.toHaveBeenCalled();
  videos[2].readyState = 2;
  advance(16);
  expect(tree.root.findAllByProps({ 'aria-hidden': false })).toHaveLength(1);
});

it('перезапускает зависший поток, даже если приходят события с прежним временем', () => {
  const [first, second] = videos;
  first.readyState = second.readyState = 2;
  advance(16);
  for (let secondIndex = 1; secondIndex <= 8; secondIndex++) {
    second.currentTime = secondIndex;
    for (const video of videos) video.dispatchEvent(new Event('timeupdate'));
    advance(1000);
  }
  expect(first.load).toHaveBeenCalled();
  expect(second.load).not.toHaveBeenCalled();
  advance(3000);
  expect(videos.map(v => v.src)).toEqual(['/a.m3u8', '/b.m3u8', '/a.m3u8']);
});
