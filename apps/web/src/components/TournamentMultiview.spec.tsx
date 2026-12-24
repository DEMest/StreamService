import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TournamentMultiview } from './TournamentMultiview';
import type { Timeline } from '@/lib/timing';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: (_, key) => key === '__esModule' ? true : 'svg' }));
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: (phone: boolean) => !phone }));
jest.mock('./BoutReplays', () => ({ BoutReplays: () => null }));
let mockLayout: unknown;
let mockCatalog: unknown;
let mockFirstUrl: string | null;
let mockFirstQuad: number | null;
let mockSecondUrl: string;
const mockExtra: unknown[] = [];
const mockBouts: unknown[] = [];
const mockTimelines = new Map<string, Timeline>();
jest.mock('./Chat', () => ({ Chat: 'aside' }));
jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: {
      id: 'cup',
      catalog: mockCatalog,
      multiviewLayout: mockLayout,
      venues: [
        { id: 'a', number: 1, hlsUrl: mockFirstUrl, quad: mockFirstQuad },
        { id: 'b', number: 2, hlsUrl: mockSecondUrl, quad: 2 }, ...mockExtra,
      ],
    },
  }),
}));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: mockBouts, snapshot: {}, timelines: mockTimelines }),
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
  seekable = { length: 0, start: () => 0, end: () => 0 };
  currentTime = 0;
  play = jest.fn(async () => {});
  pause = jest.fn();
  canPlayType = () => 'probably';
  removeAttribute = jest.fn();
  load = jest.fn();
}

let tree: ReactTestRenderer;
let videos: Video[];
let canvases: { width: number; height: number; resize: () => void }[];
const drawImage = jest.fn();

function advance(ms: number) {
  act(() => { jest.advanceTimersByTime(ms); });
}

function click(label: string) {
  act(() => { tree.root.findByProps({ 'aria-label': label }).props.onClick({ detail: 0, stopPropagation() {} }); });
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: Object.assign(new EventTarget(), {
      innerWidth: 390, innerHeight: 840, setTimeout, clearTimeout, setInterval, clearInterval,
    }),
    ResizeObserver: class {
      constructor(private resize: () => void) {}
      observe(canvas: HTMLCanvasElement) { canvases.push(Object.assign(canvas, { resize: this.resize })); }
      disconnect() {}
    },
    requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16),
    cancelAnimationFrame: clearTimeout,
  });
  mockLayout = undefined;
  mockCatalog = undefined;
  mockFirstUrl = '/a.m3u8';
  mockFirstQuad = null;
  mockSecondUrl = '/b.m3u8';
  mockExtra.length = mockBouts.length = 0;
  mockTimelines.clear();
  videos = [];
  canvases = [];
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

function showComposite() {
  const url = 'https://cdn.example/api/v1/public/orgs/club/streams/mats/live/hls/master.m3u8';
  mockFirstUrl = mockSecondUrl = url;
  mockFirstQuad = 1;
  mockExtra.push({ id: 'c', number: 3, hlsUrl: url, quad: 3 }, { id: 'd', number: 4, hlsUrl: url, quad: 4 });
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  const streams = videos.filter(v => v.src === url);
  expect(streams).toHaveLength(1);
  return streams[0];
}

it('в альбомном режиме открывает разделы от края видео, не перехватывая перемотку и прокрутку', () => {
  const video = showComposite();
  Object.assign(window, { innerWidth: 844, innerHeight: 390 });
  act(() => { window.dispatchEvent(new Event('resize')); });
  const frame = tree.root.findByProps({ 'data-player-full': true });
  const surface = frame.parent!;
  function swipe(x: number, dx: number, dy = 0, control = false) {
    const target = { closest: (selector: string) => selector === '[data-menu-swipe]' || control };
    act(() => surface.props.onTouchStart({ target, touches: [{ clientX: x, clientY: 100 }] }));
    act(() => surface.props.onTouchEnd({ touches: [], changedTouches: [{ clientX: x + dx, clientY: 100 + dy }] }));
  }
  swipe(35, 92, 0, true);
  swipe(35, 92, 110);
  swipe(220, 92);
  expect(frame.findAllByType('dialog')).toHaveLength(0);
  swipe(35, 92);
  expect(frame.findByType('dialog').props['aria-label']).toBe('Разделы турнира');
  swipe(220, -102);
  expect(frame.findAllByType('dialog')).toHaveLength(0);
  expect(video.load).not.toHaveBeenCalled();
});

it('показывает весь составной поток с одной дорожкой и перемоткой, четверть только по выбору', () => {
  const video = showComposite();
  expect(tree.root.findAllByProps({ 'aria-label': 'Включить звук' })).toHaveLength(1);
  const strip = tree.root.findByProps({ 'aria-label': 'Камеры' });
  const expected = ['Камера 1', 'Камера 2', 'Камера 3', 'Камера 4'];
  expect(strip.findAllByType('button').slice(1).map(item => item.children.join(''))).toEqual(expected);
  video.readyState = 2;
  video.currentTime = 115;
  video.seekable = { length: 1, start: () => 50, end: () => 120 };
  act(() => { video.dispatchEvent(new Event('timeupdate')); });
  advance(100);
  expect(tree.root.findAllByType('canvas')).toHaveLength(1);
  expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 720, 0, 0, 640, 360);
  click('Включить звук');
  expect(video.muted).toBe(false);
  click('Камера 4');
  advance(40);
  expect(drawImage).toHaveBeenCalledWith(video, 640, 360, 640, 360, 0, 0, 640, 360);
  const slider = tree.root.findByProps({ 'aria-label': 'Позиция в эфире' });
  act(() => slider.props.onChange({ target: { valueAsNumber: 75 } }));
  expect(video.currentTime).toBe(75);
  click('Все ковры');
  expect(video.muted).toBe(false);
  expect(video.load).not.toHaveBeenCalled();
  expect(tree.root.findAllByType('canvas')).toHaveLength(1);
});

it('наведение мыши в узком окне открывает всю панель, клик приближает нужную четверть и возвращает сетку', () => {
  const video = showComposite();
  video.readyState = 2;
  const panel = tree.root.findByProps({ className: 'player-controls' });
  const stage = tree.root.findByProps({ 'data-count': 1 }).parent!;
  expect(panel.props['data-visible']).toBe(false);
  act(() => stage.props.onPointerEnter({ pointerType: 'mouse' }));
  advance(4000);
  expect(panel.props['data-visible']).toBe(true);
  expect(panel.findByProps({ 'aria-label': 'Позиция в эфире' })).toBeDefined();
  const fullscreen = panel.findByProps({ 'aria-label': 'На весь экран' });
  expect(fullscreen.children).toHaveLength(1);
  expect(fullscreen.findByType('svg')).toBeDefined();
  for (const [quad, x, y] of [[1, 0, 0], [2, 640, 0], [3, 0, 360], [4, 640, 360]]) {
    const region = tree.root.findByProps({ 'data-quad': quad });
    const zoom = region.findByProps({ 'aria-label': `Развернуть · Ковёр ${quad}` });
    act(() => zoom.props.onClick({ detail: 1, stopPropagation() {} }));
    expect(tree.root.findByProps({ 'aria-label': `Камера ${quad}` }).props['aria-pressed']).toBe(true);
    drawImage.mockClear();
    advance(32);
    expect(drawImage).toHaveBeenCalledWith(video, x, y, 640, 360, 0, 0, 640, 360);
    click('Вернуть все ковры');
    expect(tree.root.findByProps({ 'aria-label': 'Все ковры' }).props['aria-pressed']).toBe(true);
  }
  expect(video.load).not.toHaveBeenCalled();
  act(() => stage.props.onPointerLeave({ pointerType: 'mouse' }));
  expect(panel.props['data-visible']).toBe(false);
});

it('касание любой части сетки на широком экране только показывает или скрывает управление', () => {
  const grid = tree.root.findByProps({ 'data-count': 2 });
  const panel = tree.root.findByProps({ className: 'player-controls' });
  const stopPropagation = jest.fn();
  const tap = () => act(() => {
    grid.parent!.props.onPointerEnter({ pointerType: 'touch' });
    grid.findByProps({ 'aria-label': 'Развернуть · Ковёр 2' }).props.onClick({ detail: 1, stopPropagation });
  });
  tap();
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  expect(panel.props['data-visible']).toBe(true);
  tap();
  expect(panel.props['data-visible']).toBe(false);
  tap();
  advance(3600);
  expect(panel.props['data-visible']).toBe(false);
  expect(tree.root.findAllByType('video')).toHaveLength(2);
  expect(tree.root.findByProps({ 'aria-label': 'Пауза' })).toBeDefined();
});

it('показывает время по краям шкалы и сохраняет выбранную точку при обновлении эфира', () => {
  const video = showComposite();
  video.readyState = 2;
  video.seekable = { length: 1, start: () => 50, end: () => 120 };
  video.currentTime = 113;
  act(() => { video.dispatchEvent(new Event('timeupdate')); });
  advance(3600);
  expect(tree.root.findByProps({ className: 'player-controls' }).props['data-visible']).toBe(false);
  const scale = tree.root.findByProps({ className: 'player-time' });
  const position = scale.findByProps({ 'aria-label': 'Позиция в эфире' });
  const times = () => scale.findAllByType('span').map(span => span.children.join(''));
  expect(times()).toEqual(['1:03', '1:10']);
  act(() => position.props.onPointerDown());
  act(() => position.props.onChange({ target: { valueAsNumber: 75 } }));
  video.currentTime = 114;
  act(() => { video.dispatchEvent(new Event('timeupdate')); });
  expect(position.props.value).toBe(75);
  expect(times()).toEqual(['0:25', '1:10']);
  act(() => position.props.onPointerUp());
  act(() => position.props.onChange({ target: { valueAsNumber: position.props.value } }));
  expect(video.currentTime).toBe(75);
  expect(tree.root.findByProps({ 'aria-label': 'Вернуться в эфир' })).toBeDefined();
});

it('перематывает независимые потоки относительно их живого края и не перезапускает паузу', () => {
  const [a, b] = videos;
  videos.forEach((video, i) => {
    video.readyState = 2;
    video.currentTime = 110 + 500 * i;
    video.seekable = { length: 1, start: () => 20 + i * 500, end: () => 120 + i * 500 };
    act(() => { video.dispatchEvent(new Event('timeupdate')); });
  });
  advance(20);
  const slider = tree.root.findByProps({ 'aria-label': 'Позиция в эфире' });
  act(() => slider.props.onChange({ target: { valueAsNumber: 70 } }));
  expect([a.currentTime, b.currentTime]).toEqual([70, 570]);
  click('Пауза');
  advance(12_000);
  expect(videos).toHaveLength(2);
  expect(a.load).not.toHaveBeenCalled();
  expect(b.load).not.toHaveBeenCalled();
  click('Продолжить');
  click('Вернуться в эфир');
  expect([a.currentTime, b.currentTime]).toEqual([120, 620]);
});

it('при приближении сохраняет старый кадр до отрисовки видео в новом размере', () => {
  const video = videos[1];
  const canvas = canvases.at(-1)!;
  video.readyState = 2;
  advance(20);
  click('Камера 2');
  video.readyState = 1;
  Object.assign(canvas, { offsetWidth: 960, offsetHeight: 540 });
  canvas.resize();
  advance(40);
  expect([canvas.width, canvas.height]).toEqual([640, 360]);
  video.readyState = 2;
  advance(20);
  expect([canvas.width, canvas.height]).toEqual([960, 540]);
  expect(drawImage).toHaveBeenLastCalledWith(video, 640, 0, 640, 360, 0, 0, 960, 540);
});

it('показывает предыдущую камеру со звуком до первого кадра новой, затем оставляет только новую', () => {
  const first = videos[0];
  first.readyState = 2;
  advance(20);
  click('Камера 1');
  click('Включить звук');
  click('Камера 2');
  const next = videos.at(-1)!;
  advance(800);
  expect(first.load).not.toHaveBeenCalled();
  expect([first.muted, next.muted]).toEqual([false, true]);
  expect(tree.root.findByProps({ 'data-switch': 'waiting' })).toBeDefined();
  next.readyState = 2;
  advance(20);
  expect([first.muted, next.muted]).toEqual([true, false]);
  expect(tree.root.findByProps({ 'data-switch': 'enter' })).toBeDefined();
  expect(tree.root.findAllByType('video')).toHaveLength(2);
  advance(300);
  expect(first.load).toHaveBeenCalledTimes(1);
  expect(next.load).not.toHaveBeenCalled();
  expect(tree.root.findAllByType('video')).toHaveLength(1);
});

it('при смене выбора до загрузки не перезапускает исходную камеру', () => {
  const first = videos[0];
  first.readyState = 2;
  advance(20);
  click('Камера 1');
  click('Камера 2');
  const canceled = videos.at(-1)!;
  click('Камера 1');
  advance(300);
  expect(first.load).not.toHaveBeenCalled();
  expect(canceled.load).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType('video')).toHaveLength(1);
});

it('возврат в сетку во время загрузки сохраняет звук последней видимой камеры', () => {
  const first = videos[0];
  first.readyState = 2;
  advance(20);
  click('Камера 1');
  click('Включить звук');
  click('Камера 2');
  click('Все ковры');
  expect([first.muted, videos.at(-1)!.muted]).toEqual([false, true]);
  expect(first.load).not.toHaveBeenCalled();
  expect(tree.root.findAllByType('video')).toHaveLength(2);
});

it('если новая камера недоступна, оставляет зрителя на прежней и позволяет повторить выбор', () => {
  const first = videos[0];
  first.readyState = 2;
  advance(20);
  click('Камера 1');
  click('Включить звук');
  click('Камера 2');
  advance(3000);
  first.currentTime = 3;
  act(() => { first.dispatchEvent(new Event('timeupdate')); });
  advance(3100);
  expect(first.load).not.toHaveBeenCalled();
  expect(first.muted).toBe(false);
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(tree.root.findByProps({ 'aria-label': 'Камера 1' }).props['aria-pressed']).toBe(true);
  const notices = tree.root.findAllByProps({ role: 'status' }).map(node => node.children.join(''));
  expect(notices).toContain('Камера 2 недоступна');
  click('Камера 2');
  expect(tree.root.findByProps({ 'data-switch': 'waiting' })).toBeDefined();
});

it('не раскрывает новый поток, пока браузер ищет нужный кадр на паузе', () => {
  videos[1].readyState = 2;
  advance(20);
  click('Камера 2');
  click('Пауза');
  click('Камера 1');
  const next = Object.assign(videos.at(-1)!, { readyState: 2, seeking: true });
  advance(120);
  expect(tree.root.findByProps({ 'data-switch': 'waiting' })).toBeDefined();
  next.seeking = false;
  advance(20);
  expect(tree.root.findByProps({ 'data-switch': 'enter' })).toBeDefined();
});

it('при смене камеры на паузе не теряет кадр, по возврате добавляет к задержке время паузы', () => {
  const [a, b] = videos;
  for (const video of videos) {
    video.readyState = 2;
    video.currentTime = 115;
    video.seekable = { length: 1, start: () => 10, end: () => 120 };
    act(() => { video.dispatchEvent(new Event('timeupdate')); });
  }
  const slider = tree.root.findByProps({ 'aria-label': 'Позиция в эфире' });
  act(() => slider.props.onChange({ target: { valueAsNumber: 75 } }));
  click('Пауза');
  click('Камера 2');
  drawImage.mockClear();
  advance(5000);
  expect(drawImage).toHaveBeenCalledWith(b, 640, 0, 640, 360, 0, 0, 640, 360);
  click('Продолжить');
  b.currentTime = 76;
  b.seekable.end = () => 126;
  act(() => { b.dispatchEvent(new Event('timeupdate')); });
  expect(b.currentTime).toBe(76);
  click('Все ковры');
  const next = videos.at(-1)!;
  expect(next).not.toBe(a);
  next.readyState = 2;
  next.seekable = { length: 1, start: () => 500, end: () => 620 };
  act(() => { next.dispatchEvent(new Event('timeupdate')); });
  expect(next.currentTime).toBe(570);
  expect(b.load).not.toHaveBeenCalled();
});

it('показывает четыре табло с одного плеера, отключить отдельное табло может только Студия', () => {
  ['a', 'b', 'c', 'd'].forEach((venueId, index) => {
    mockTimelines.set(venueId, {
      offsetMs: 2000, history: [{
        at: Date.now() - 1500, delayMs: 3000, venueId, venueNumber: index + 1,
        boutId: `fight-${venueId}`, redScore: index + 1, blueScore: 0, redWarnings: 0, blueWarnings: 0, overlay: true,
      }],
    });
  });
  const video = showComposite();
  video.readyState = 2;
  advance(300);
  for (const score of [1, 2, 3, 4]) {
    expect(tree.root.findByProps({ 'aria-label': `Счёт на видео ${score} : 0` })).toBeDefined();
  }
  expect(tree.root.findAllByProps({ 'aria-label': 'Скрыть счёт с видео' })).toHaveLength(0);
  const first = mockTimelines.get('a')!;
  const original = first.history[0];
  video.readyState = 1;
  first.history = [{ ...original, at: Date.now() + 1000, redScore: 7 }];
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  advance(500);
  expect(tree.root.findByProps({ 'aria-label': 'Счёт на видео 1 : 0' })).toBeDefined();
  video.readyState = 2;
  first.history = [original, ...first.history];
  mockTimelines.get('b')!.history[0].overlay = false;
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findAllByProps({ 'aria-label': 'Счёт на видео 2 : 0' })).toHaveLength(0);
  for (const score of [1, 3, 4]) {
    expect(tree.root.findByProps({ 'aria-label': `Счёт на видео ${score} : 0` })).toBeDefined();
  }
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  act(() => tree.update(<TournamentMultiview eventId="cup" phone mini="posters" />));
  advance(200);
  expect(tree.root.findByProps({ 'aria-label': 'Счёт на видео 1 : 0' })).toBeDefined();
});

it('возвращает табло одного ковра после трёхминутного разрыва без перезагрузки плееров', () => {
  const start = Date.now();
  ['c', 'd'].forEach((venueId, index) => {
    mockExtra.push({ id: venueId, number: index + 3, hlsUrl: `/${venueId}.m3u8` });
    mockTimelines.set(venueId, {
      offsetMs: 0, history: [{
        at: start - 30_000, delayMs: 8_000, venueId, venueNumber: index + 3,
        boutId: `fight-${venueId}`, redScore: 0, blueScore: 0, redWarnings: 0, blueWarnings: 0, overlay: true,
      }],
    });
  });
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  const [, , c, d] = videos;
  for (const video of [c, d]) {
    video.readyState = 4;
    video.currentTime = 8_000;
    video.seekable = { length: 1, start: () => 0, end: () => video.currentTime + 20 };
  }
  advance(200);
  const boards = () => tree.root.findAll(node => node.props['aria-label']?.startsWith('Счёт на видео'))
    .map(node => node.props['aria-label']);
  expect(boards()).toEqual(['Счёт на видео 0 : 0', 'Счёт на видео 0 : 0']);

  jest.setSystemTime(start + 180_000);
  d.currentTime += 180;
  mockTimelines.forEach((timeline, id) => {
    const point = timeline.history[0];
    timeline.history = [
      { ...point, at: Date.now() - 30_000, redScore: id === 'c' ? 2 : 0, blueScore: id === 'd' ? 4 : 0 },
      { ...point, at: Date.now() - 5_000, redScore: 7 },
    ];
  });
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  advance(200);
  expect(boards()).toEqual(['Счёт на видео 0 : 0', 'Счёт на видео 0 : 4']);
  for (let segment = 0; segment < 2; segment++) {
    advance(1_800);
    c.currentTime += 2;
    d.currentTime += 2;
    advance(200);
  }
  expect(boards()).toEqual(['Счёт на видео 2 : 0', 'Счёт на видео 0 : 4']);
  expect(videos).toHaveLength(4);
});

it.each([false, true])('расписание доступно из разделов и не дублируется рядом с камерами, телефон = %s', phone => {
  mockCatalog = { source: 'local', boutCount: 3, finishedCount: 1 };
  act(() => tree.update(<TournamentMultiview eventId="cup" phone={phone} />));
  const switcher = tree.root.findByProps({ 'aria-label': 'Камеры' }).parent!;
  expect(switcher.findAllByType('button').map(button => button.props['aria-label']))
    .toEqual(['Все ковры', 'Камера 1', 'Камера 2']);
  if (phone) click('Разделы турнира');
  expect(tree.root.findByProps({ href: '/events/cup?tab=schedule' })).toBeDefined();
});

it('расписание позволяет выбрать ковёр без видео и открыть его очередь, не сворачивая сетку', () => {
  mockExtra.push({ id: 'c', number: 3, hlsUrl: null });
  mockBouts.push({ id: 'next/1', status: 'waiting', venueId: 'c', redLastName: 'Котов', blueLastName: 'Львов' },
    { id: 'foreign', status: 'waiting', venueId: 'b' });
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  const players = videos.slice();
  click('Показать схватки · Ковёр 3');
  click('Показать схватки · Ковёр 3');
  expect(tree.root.findAllByProps({ 'aria-label': 'Ковёр 1' })).toHaveLength(1);
  expect(tree.root.findByProps({ 'aria-label': 'Показать схватки · Ковёр 3' }).props['aria-pressed']).toBe(true);
  expect(tree.root.findByProps({ 'aria-label': 'Ковёр 3' }).props['aria-current']).toBe(true);
  expect(tree.root.findByProps({ 'aria-label': 'Ковёр 1' }).props['aria-current']).toBeUndefined();
  expect(tree.root.findByProps({ href: '/events/cup?boutId=next%2F1' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/events/cup?boutId=foreign' })).toHaveLength(0);
  expect(videos).toEqual(players);
  act(() => tree.root.findByProps({ 'aria-label': 'Ковёр' }).props.onChange({ target: { value: 'b' } }));
  expect(tree.root.findByProps({ href: '/events/cup?boutId=foreign' })).toBeDefined();
  click('Включить звук');
  expect(videos.map(v => v.muted)).toEqual([false, true]);
  expect(tree.root.findAllByProps({ 'aria-label': 'Ковёр 1' })).toHaveLength(1);
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findByProps({ 'aria-label': 'Ковёр' }).props.value).toBe('b');
});

it('увеличивает каждую четверть CDN-потока без повторной загрузки и сохраняет плеер в мини-режиме', () => {
  const video = showComposite();
  expect(tree.root.findByType('video').props.crossOrigin).toBe('anonymous');
  video.readyState = 2;
  click('Включить звук');
  [[0, 0], [640, 0], [0, 360], [640, 360]].forEach(([x, y], i) => {
    click(`Камера ${i + 1}`);
    drawImage.mockClear();
    advance(16);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(video, x, y, 640, 360, 0, 0, 640, 360);
    expect(video.muted).toBe(false);
  });
  click('Все ковры');
  act(() => tree.update(<TournamentMultiview eventId="cup" phone mini="posters" />));
  expect(tree.root.findAllByType('canvas')).toHaveLength(1);
  expect(video.muted).toBe(false);
  act(() => tree.update(<TournamentMultiview eventId="cup" phone mini="bouts" />));
  expect(video.muted).toBe(true);
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findAllByType('canvas')).toHaveLength(1);
  expect(video.load).not.toHaveBeenCalled();
  expect(videos.filter(v => v.src === video.src)).toHaveLength(1);
});

it('после ошибки скрывает все квадранты и делает один повтор на источник', () => {
  const video = showComposite();
  video.readyState = 2;
  advance(16);
  act(() => tree.root.findByType('video').props.onError());
  advance(16);
  const waiting = () => tree.root.findAllByType('p').filter(p => p.children.includes('Ожидаем видео с ковра…'));
  expect(waiting()).toHaveLength(1);
  advance(3000);
  const attempts = videos.filter(v => v.src === video.src);
  expect(attempts).toHaveLength(2);
  attempts[1].readyState = 2;
  drawImage.mockClear();
  advance(16);
  expect(waiting()).toHaveLength(0);
  expect(drawImage).toHaveBeenCalledTimes(1);
  expect(drawImage.mock.calls.every(([v]) => v === attempts[1])).toBe(true);
});

it('различает полные URL, сохраняет порядок ковров и звук при смене первого ковра общего потока', () => {
  mockFirstUrl = '/live.m3u8?key=a';
  mockSecondUrl = '/live.m3u8?key=b';
  mockExtra.push({ id: 'c', number: 3, hlsUrl: mockFirstUrl, quad: 3 });
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  expect(tree.root.findAllByType('video')).toHaveLength(2);
  expect(tree.root.findAllByType('section').map(s => s.props['aria-label'])).toEqual(['Ковёр 1, Ковёр 3', 'Ковёр 2']);
  const strip = tree.root.findByProps({ 'aria-label': 'Камеры' });
  const labels = strip.findAllByType('button').slice(1, 4).map(b => b.children[0]);
  expect(labels).toEqual(['Камера 1', 'Камера 2', 'Камера 3']);
  const shared = videos.find(v => v.src === mockFirstUrl)!;
  click('Включить звук');
  expect(shared.muted).toBe(false);
  expect(videos.find(v => v.src === mockSecondUrl)?.muted).toBe(true);
  mockFirstUrl = null;
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  expect(shared.load).not.toHaveBeenCalled();
  expect(shared.muted).toBe(false);
  expect(videos.filter(v => v.src === shared.src)).toHaveLength(1);
});

it('показывает видео только после первого кадра и вырезает нужный квадрант', () => {
  const [, second] = videos;
  expect(second.src).toBe('/b.m3u8');
  expect(second.play).toHaveBeenCalled();
  const hiddenVideos = () => tree.root.findAllByProps({ 'aria-hidden': true }).flatMap(el => el.findAllByType('video'));
  expect(hiddenVideos()).toHaveLength(2);
  second.readyState = 2;
  advance(16);
  expect(drawImage).toHaveBeenCalledWith(second, 640, 0, 640, 360, 0, 0, 640, 360);
  expect(hiddenVideos()).toHaveLength(1);
});

it('у сетки один динамик, звук следует за камерой, возврат к сетке сохраняет громкость и тишину остальных', () => {
  const speakers = () => tree.root.findAllByType('button').filter(b => b.props['aria-label']?.includes('звук'));
  expect(speakers()).toHaveLength(1);
  expect(videos.map(v => v.muted)).toEqual([true, true]);
  click('Включить звук');
  expect(videos.map(v => v.muted)).toEqual([false, true]);
  const volume = tree.root.findByProps({ 'aria-label': 'Громкость' });
  act(() => volume.props.onChange({ target: { valueAsNumber: .4 } }));
  click('Развернуть · Ковёр 2');
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(videos[0].removeAttribute).toHaveBeenCalledWith('src');
  expect(videos[1].load).not.toHaveBeenCalled();
  expect(videos[1].muted).toBe(false);
  expect(videos).toHaveLength(2);
  click('Вернуть все ковры');
  expect(volume.props.value).toBe(.4);
  expect(videos.slice(1).map(v => v.muted)).toEqual([false, true]);
  expect(speakers()).toHaveLength(1);
  click('Выключить звук');
  click('Камера 1');
  expect(videos.at(-1)?.muted).toBe(true);
  click('Включить звук');
  expect(volume.props.value).toBe(.4);
  expect(videos.at(-1)?.muted).toBe(false);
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

it('при переходе в ленту оставляет только выбранное видео, возврат не перезагружает его', () => {
  click('Камера 2');
  click('Включить звук');
  const second = videos[1];
  act(() => tree.update(<TournamentMultiview eventId="cup" mini="posters" />));
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(tree.root.findByType('a').props.href).toBe('/events/cup/multiview');
  expect(tree.root.findByType('a').props.replace).toBeFalsy();
  click('Перенести мини-плеер вниз');
  expect(tree.root.findByProps({ role: 'complementary' }).props['data-bottom']).toBe('');
  click('Перенести мини-плеер вверх');
  expect(second.muted).toBe(false);
  expect(second.load).not.toHaveBeenCalled();
  act(() => tree.update(<TournamentMultiview eventId="cup" mini="bouts" />));
  expect(second.muted).toBe(true);
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  expect(tree.root.findByProps({ 'aria-label': 'Все ковры' }).props['aria-pressed']).toBe(true);
  expect(tree.root.findAllByType('video')).toHaveLength(2);
  expect(second.load).not.toHaveBeenCalled();
  expect(videos).toHaveLength(3);
});

it('после мини-плеера показывает все четверти, сохраняя один декодер', () => {
  const video = showComposite();
  click('Камера 3');
  act(() => tree.update(<TournamentMultiview eventId="cup" phone mini="posters" />));
  expect(tree.root.findByProps({ role: 'complementary' }).findByType('section').props['aria-label']).toBe('Ковёр 3');
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findByProps({ 'aria-label': 'Все ковры' }).props['aria-pressed']).toBe(true);
  expect(video.load).not.toHaveBeenCalled();
});

it('сохраняет общий чат турнира при смене камеры и просмотре расписания ковра без видео', () => {
  const hls = '/api/v1/public/orgs/club/streams/three/live/hls/master.m3u8';
  mockExtra.push({ id: 'c', number: 3, hlsUrl: hls, quad: null }, { id: 'd', number: 4, hlsUrl: null });
  mockBouts.push({ id: 'fight', venueNumber: 4, status: 'live', redScore: 5, blueScore: 2 });
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findByProps({ 'data-count': 3 })).toBeDefined();
  click('Камера 3');
  click('Включить звук');
  expect(videos[2].muted).toBe(false);
  click('Открыть чат');
  const chat = tree.root.findByProps({ streamSlug: 'three' });
  expect(chat.props.orgSlug).toBe('club');
  expect(chat.props.eventId).toBe('cup');
  click('Камера 1');
  click('Показать схватки · Ковёр 4');
  expect(tree.root.findByProps({ streamSlug: 'three' })).toBe(chat);
  expect(tree.root.findByProps({ 'aria-label': 'Чат турнира' }).props.hidden).toBe(false);
  expect(tree.root.findAllByProps({ 'aria-label': 'Счёт 5 : 2' }).length).toBeGreaterThan(0);
  expect(tree.root.findByProps({ href: '/events/cup?boutId=fight' })).toBeDefined();
});

it('различает ковры по ID, сохраняет итог до старта следующей пары и не затрагивает соседний ковёр', () => {
  const bout = {
    id: 'one', venueId: 'b', venueNumber: 1, redLastName: 'Иванов', blueLastName: 'Петров',
    status: 'live', redScore: 3, blueScore: 3, redWarnings: 1, blueWarnings: 2, leader: 'blue',
  };
  const render = () => act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  const first = () => tree.root.findByProps({ 'aria-label': 'Ковёр 1' });
  const second = () => tree.root.findByProps({ 'aria-label': 'Ковёр 2' });
  mockBouts.push(bout);
  render();
  expect(first().findAllByType('strong')).toHaveLength(0);
  expect(second().findByProps({ children: 'Лидер · Петров' })).toBeDefined();
  expect(second().findByProps({ 'aria-label': 'Счёт 3 : 3' })).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).toContain('Предупреждения');
  mockBouts[0] = {
    ...bout, status: 'finished', endedAt: '2026-12-15T10:01:00Z', redWarnings: 3,
    winner: 'blue', victoryMethod: 'warnings',
  };
  render();
  expect(second().findByProps({ children: 'Победитель · Петров' })).toBeDefined();
  expect(second().findByProps({ children: 'Три предупреждения' })).toBeDefined();
  mockBouts.push({
    ...bout, id: 'two', status: 'finished', endedAt: '2026-12-15T10:02:00Z', redScore: 0, blueScore: 0,
    redWarnings: 0, blueWarnings: 0, winner: 'red', victoryMethod: 'walkover',
  });
  render();
  expect(second().findByProps({ children: 'Победитель · Иванов' })).toBeDefined();
  expect(second().findByType('strong').children).toEqual(['Неявка']);
  mockBouts.push({ ...bout, id: 'three', leader: null });
  render();
  expect(second().findByType('strong').children).toEqual(['3 : 3']);
  expect(second().findAllByProps({ children: 'Лидер · Петров' })).toHaveLength(0);
  expect(first().findAllByType('strong')).toHaveLength(0);
  expect(videos).toHaveLength(2);
});

it('показывает подписи быстрой схватки и выбирает последний старт до получения финиша предыдущей пары', () => {
  const quick = {
    id: 'quick', venueId: 'c', venueNumber: 3, status: 'live', redScore: 0, blueScore: 0, revision: 1,
    startedAt: '2026-12-15T10:01:00Z', redAthlete: null, blueAthlete: null, redLabel: '№17', blueLabel: null,
  };
  mockExtra.push({ id: 'c', number: 3, hlsUrl: null, liveBout: quick });
  const render = () => act(() => tree.update(<TournamentMultiview eventId="cup" />));
  const third = () => tree.root.findByProps({ 'aria-label': 'Ковёр 3' });
  render();
  expect(third().findByProps({ children: '№17' })).toBeDefined();
  expect(third().findByProps({ children: 'Синий' })).toBeDefined();
  mockBouts.push(
    { ...quick, id: 'old', startedAt: '2026-12-15T10:00:00Z', redLastName: 'Иванов', blueLastName: 'Петров' },
    { ...quick, revision: 2, redLastName: 'Смирнов', blueLastName: '№9' },
  );
  render();
  expect(third().findByProps({ children: 'Смирнов' })).toBeDefined();
  expect(third().findByProps({ children: 'Красный угол' }).type).toBe('small');
  expect(third().findByProps({ children: 'Синий угол' }).type).toBe('small');
  expect(third().findByProps({ children: '№9' })).toBeDefined();
  expect(third().findAllByProps({ children: '№17' })).toHaveLength(0);
  expect(videos).toHaveLength(2);
});

it('выбирает более свежую версию пары и не возвращает её в эфир при запоздалом ответе турнира', () => {
  const live = { id: 'one', venueId: 'c', venueNumber: 3, status: 'live', redScore: 4, blueScore: 2, revision: 3 };
  mockExtra.push({ id: 'c', number: 3, hlsUrl: null, liveBout: live });
  mockBouts.push({ ...live, revision: 2, redScore: 2 });
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 4 : 2' })).toBeDefined();
  mockBouts[0] = {
    ...live, status: 'finished', revision: 4, redScore: 10, endedAt: '2026-12-15T10:01:00Z',
    winner: 'red', victoryMethod: 'technical',
  };
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 10 : 2' })).toBeDefined();
  expect(tree.root.findByProps({ children: 'Техническое превосходство' })).toBeDefined();
});

it('убирает мини-плеер после окончания выбранного канала, не включая чужой звук', () => {
  mockExtra.push({ id: 'c', number: 3, hlsUrl: '/c.m3u8' });
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  click('Камера 3');
  click('Включить звук');
  const close = jest.fn();
  mockExtra.length = 0;
  act(() => tree.update(<TournamentMultiview eventId="cup" mini="posters" onClose={close} />));
  expect(close).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType('video')).toHaveLength(0);
});

it('не переносит звук на другой источник при замене канала того же ковра', () => {
  click('Включить звук');
  mockFirstUrl = '/new.m3u8';
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(videos.at(-1)?.src).toBe('/new.m3u8');
  expect(videos.at(-1)?.muted).toBe(true);
});

it.each([null, '/new.m3u8'])('не меняет источник мини-плеера при обновлении первого ковра до %s', url => {
  const close = jest.fn();
  act(() => tree.update(<TournamentMultiview eventId="cup" mini="posters" onClose={close} />));
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  mockFirstUrl = url;
  act(() => tree.update(<TournamentMultiview eventId="cup" mini="posters" onClose={close} />));
  expect(close).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType('video')).toHaveLength(0);
});

it('применяет порядок и табло на лету без потери звука и повторной загрузки камер', () => {
  click('Включить звук');
  const players = videos.slice();
  mockBouts.push({ id: 'm1', venueNumber: 1, status: 'live', redScore: 1, blueScore: 2 },
    { id: 'm2', venueNumber: 2, status: 'live', redScore: 7, blueScore: 3 });
  mockLayout = { preset: 'lead', panel: 'left', tiles: [{ id: 'b', score: 'hidden' }, { id: 'a', score: 'above' }] };
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  const grid = tree.root.findByProps({ 'data-preset': 'lead' });
  expect(grid.findAllByType('section').map(tile => tile.props['aria-label'])).toEqual(['Ковёр 2', 'Ковёр 1']);
  expect(grid.findAllByProps({ 'aria-label': 'Счёт 7 : 3' })).toHaveLength(0);
  expect(grid.findByProps({ 'data-score': 'above' }).findByProps({ 'aria-label': 'Счёт 1 : 2' })).toBeDefined();
  expect(tree.root.findAllByProps({ 'aria-label': 'Выбранный ковёр' })).toHaveLength(0);
  expect(videos.map(v => v.muted)).toEqual([false, true]);
  expect(videos).toEqual(players);
});

function addCameras(total: number, phone = false) {
  for (let number = 3; number <= total; number++) {
    mockExtra.push({ id: String(number), number, hlsUrl: `/${number}.m3u8`, quad: null });
  }
  act(() => tree.update(<TournamentMultiview eventId="cup" phone={phone} />));
}

it('показывает 16 камер, выбранную увеличивает без перезагрузки и возвращает в сетку', () => {
  addCameras(16);
  expect(tree.root.findByProps({ 'data-count': 16 }).findAllByType('video')).toHaveLength(16);
  const sixteenth = videos[15];
  sixteenth.readyState = 2;
  advance(16);
  expect(drawImage).not.toHaveBeenCalled();
  const tile = tree.root.findByProps({ 'aria-label': 'Ковёр 16' });
  expect(tile.findByType('video').props.style.opacity).toBe(1);
  expect(tile.findAllByProps({ 'aria-hidden': true })).toHaveLength(0);
  click('Включить звук');
  click('Развернуть · Ковёр 16');
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(sixteenth.muted).toBe(false);
  expect(sixteenth.pause).not.toHaveBeenCalled();
  for (const other of videos.slice(0, 15)) {
    expect(other.pause).toHaveBeenCalledTimes(1);
    expect(other.pause.mock.invocationCallOrder[0]).toBeLessThan(other.load.mock.invocationCallOrder[0]);
  }
  click('Вернуть все ковры');
  expect(tree.root.findAllByType('video')).toHaveLength(16);
  expect(sixteenth.load).not.toHaveBeenCalled();
  expect(videos.filter(v => !v.load.mock.calls.length && !v.muted)).toEqual([sixteenth]);
});

it('на телефоне подключает только текущую группу, сохраняет паузу и даёт вернуться после поворота', () => {
  addCameras(9, true);
  expect(videos).toHaveLength(4);
  click('Пауза');
  click('Следующие камеры');
  expect(tree.root.findAllByType('video')).toHaveLength(4);
  expect(videos.slice(4).map(v => v.src)).toEqual(['/5.m3u8', '/6.m3u8', '/7.m3u8', '/8.m3u8']);
  click('Камера 7');
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  act(() => tree.update(<TournamentMultiview eventId="cup" />));
  click('Все ковры');
  expect(tree.root.findAllByType('video')).toHaveLength(9);
  act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  expect(tree.root.findByProps({ 'aria-label': 'Камера 7' })).toBeDefined();
  click('Следующие камеры');
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(tree.root.findByProps({ 'aria-label': 'Камера 9' })).toBeDefined();
  click('Предыдущие камеры');
  click('Продолжить');
  expect(tree.root.findByProps({ 'aria-label': 'Камера 5' })).toBeDefined();
});

it('смахивание меняет группу, не забирая прокрутку, жест разделов и перемотку', () => {
  addCameras(5, true);
  const stage = tree.root.findByProps({ 'data-menu-swipe': '' });
  const swipe = (x: number, dx: number, dy = 0, control = false) => {
    const target = { closest: () => control };
    act(() => stage.props.onTouchStart({ target, touches: [{ clientX: x, clientY: 100 }] }));
    act(() => stage.props.onTouchEnd({ touches: [], changedTouches: [{ clientX: x + dx, clientY: 100 + dy }] }));
  };
  swipe(200, -100, 0, true);
  swipe(200, -100, 140);
  expect(videos).toHaveLength(4);
  swipe(200, -100);
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  swipe(45, 98);
  expect(tree.root.findByProps({ 'aria-label': 'Камера 5' })).toBeDefined();
  swipe(120, 110);
  expect(tree.root.findAllByType('video')).toHaveLength(4);
});

it('не делит общий поток по страницам, подключает его ровно один раз и переживает потерю последней группы', () => {
  showComposite();
  mockExtra.push({ id: 'e', number: 5, hlsUrl: '/5.m3u8', quad: null });
  const render = () => act(() => tree.update(<TournamentMultiview eventId="cup" phone />));
  render();
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  click('Следующие камеры');
  click('Включить звук');
  expect(videos.at(-1)?.src).toBe('/5.m3u8');
  mockExtra.pop();
  render();
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(tree.root.findAllByProps({ 'aria-label': 'Следующие камеры' })).toHaveLength(0);
  expect(tree.root.findByProps({ 'aria-label': 'Включить звук' })).toBeDefined();
});
