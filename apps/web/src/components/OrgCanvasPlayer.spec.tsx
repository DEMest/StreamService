import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { OrgCanvasPlayer } from './OrgCanvasPlayer';

let mockDesktop = true;
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: () => mockDesktop }));
jest.mock('./MatPlayer', () => 'video');
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

const tiles = Array.from({ length: 17 }, (_, i) => ({
  streamSlug: String(i + 1), streamName: 'Канал ' + (i + 1), hlsUrl: `/camera-${i + 1}.m3u8`,
}));
let tree: ReactTestRenderer;
const videos = () => tree.root.findAllByType('video');
const click = (name: string) => act(() => {
  tree.root.findByProps({ 'aria-label': name }).props.onClick({ detail: 0, stopPropagation() {} });
});

beforeEach(() => {
  mockDesktop = true;
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 840, setInterval, clearInterval }),
  });
  act(() => { tree = create(<OrgCanvasPlayer tiles={tiles.slice(0, 5)} />); });
});

afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
});

it('показывает пятый канал, одну громкость и одну шкалу, при увеличении переключает качество', () => {
  expect(videos().map(v => v.props.streamUrl)).toEqual(tiles.slice(0, 5).map(t => t.hlsUrl));
  expect(videos().map(v => v.props.maxAutoHeight)).toEqual([480, 480, 480, 480, 480]);
  expect(tree.root.findAllByProps({ 'aria-label': 'Включить звук' })).toHaveLength(1);
  expect(tree.root.findAllByProps({ 'aria-label': 'Позиция в эфире' })).toHaveLength(1);
  const fifth = videos()[4];
  click('Включить звук');
  click('Развернуть · Канал 5');
  expect(tree.root.findByType('video')).toBe(fifth);
  expect(fifth.props.maxAutoHeight).toBe(1080);
  click('Вернуть все камеры');
  expect(videos().map(v => v.props.volume)).toEqual([0, 0, 0, 0, 1]);
  expect(fifth.props.maxAutoHeight).toBe(480);
});

it('при повороте оставляет выбранную камеру и громкость, работает без нативного fullscreen', () => {
  click('Камера 5');
  click('Включить звук');
  const fifth = tree.root.findByType('video');
  mockDesktop = false;
  act(() => {
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    tree.update(<OrgCanvasPlayer tiles={tiles.slice(0, 5)} />);
  });
  click('На весь экран');
  expect(tree.root.findByProps({ 'data-player-full': true })).toBeDefined();
  const select = tree.root.findByProps({ 'aria-label': 'Выбор камеры' });
  expect(select.findAllByType('option')).toHaveLength(7);
  Object.assign(window, { innerWidth: 844, innerHeight: 390 });
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(tree.root.findByType('video')).toBe(fifth);
  expect(fifth.props.volume).toBe(1);
  act(() => select.props.onChange({ target: { selectedIndex: 3, value: '2' } }));
  expect(tree.root.findByType('video').props.streamUrl).toBe(tiles[1].hlsUrl);
  act(() => select.props.onChange({ target: { selectedIndex: 0, value: 'group:0' } }));
  expect(videos().map(v => v.props.volume)).toEqual([0, 1, 0, 0]);
  act(() => select.props.onChange({ target: { selectedIndex: 1, value: 'group:1' } }));
  expect(tree.root.findByType('video').props.streamUrl).toBe(tiles[4].hlsUrl);
  expect(tree.root.findByProps({ 'aria-label': 'Все камеры' }).props['aria-pressed']).toBe(true);
});

it('после шестнадцатой камеры есть ещё одна группа, недоступные камеры не перехватывают звук', () => {
  act(() => tree.update(<OrgCanvasPlayer tiles={tiles} preset="row" />));
  expect(videos()).toHaveLength(16);
  expect(videos().every(v => v.props.maxAutoHeight === 240)).toBe(true);
  click('Следующие камеры');
  expect(tree.root.findByType('video').props.streamUrl).toBe(tiles[16].hlsUrl);
  click('Включить звук');
  act(() => tree.update(<OrgCanvasPlayer tiles={tiles.slice(0, 16)} />));
  expect(videos()).toHaveLength(16);
  expect(videos().every(v => v.props.volume === 0)).toBe(true);
});

it.each([4, 1])('приближает камеру с живыми соседями и возвращает соседние кадры из камеры %i', selected => {
  mockDesktop = false;
  const box = { left: 0, top: 0, width: 400, height: 225 };
  const drawImage = jest.fn();
  Object.assign(document, { createElement: () => ({ getContext: () => ({ drawImage }) }) });
  const player = {
    getVideoElement: () => ({ readyState: 4, videoWidth: 1280, videoHeight: 720 }),
    getQualityLevels: () => [], getCurrentQuality: () => -1,
  };
  const grid = {
    dataset: {},
    style: { transform: '', setProperty() {}, removeProperty() {} },
    getBoundingClientRect: () => box,
    parentElement: { style: {}, getBoundingClientRect: () => box },
    querySelectorAll: (selector: string) => selector !== '[data-camera-id]' ? [] : ['4', '1'].map(id => ({
      dataset: { cameraId: id },
      getBoundingClientRect: () => videos().length === 1 ? box : {
        left: id === '4' ? 200 : 0, top: id === '4' ? 112.5 : 0, width: 200, height: 112.5,
      },
    })),
  };
  let nextFrame: FrameRequestCallback | undefined;
  function tick(now: number) {
    const draw = nextFrame;
    nextFrame = undefined;
    draw?.(now);
  }
  Object.assign(window, {
    setTimeout, clearTimeout,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback: FrameRequestCallback) => { nextFrame = callback; return 1; },
    cancelAnimationFrame() { nextFrame = undefined; },
  });
  act(() => {
    tree.unmount();
    tree = create(<OrgCanvasPlayer tiles={tiles.slice(0, 5)} />, {
      createNodeMock: ({ props, type }) => props['data-count'] ? grid : type === 'video' ? player : null,
    });
  });
  const fourth = videos()[3];
  act(() => fourth.props.onFirstFrame());
  click('Камера 4');
  const start = grid.style.transform;
  // Даже если браузер задержал первый кадр при переключении звука,
  // зритель должен увидеть движение, а не мгновенную смену раскладки.
  const firstFrame = performance.now() + 400;
  act(() => tick(firstFrame));
  expect(grid.style.transform).not.toBe(start);
  // Даже при 30 Гц первый кадр не должен перескакивать треть пути.
  const scale = () => Number(grid.style.transform.match(/scale\(([^)]+)\)/)?.[1]);
  expect(scale()).toBeGreaterThan(1);
  expect(scale()).toBeLessThan(1.25);
  expect(videos()).toHaveLength(4);
  act(() => tick(firstFrame + 33));
  act(() => tick(firstFrame + 66));
  expect(scale()).toBeGreaterThan(1.5);
  expect(scale()).toBeLessThan(1.7);
  act(() => {
    for (let frame = 1; frame <= 10; frame++) tick(firstFrame + 66 + 16 * frame);
  });
  expect(tree.root.findByType('video')).toBe(fourth);
  if (selected !== 4) {
    click('Камера 1');
    const first = videos().find(v => v.props.streamUrl === tiles[0].hlsUrl)!;
    act(() => first.props.onFirstFrame());
    const entering = tree.root.findByProps({ 'data-switch': 'enter' });
    act(() => entering.props.onAnimationEnd({ target: entering, currentTarget: entering }));
    expect(tree.root.findByType('video')).toBe(first);
  }
  click('Все камеры');
  expect(grid.style.transform).toBeTruthy();
  expect(tree.root.findAllByType('canvas')).toHaveLength(3);
  expect(videos()[selected - 1].props.streamUrl).toBe(tiles[selected - 1].hlsUrl);
  click('Следующие камеры');
  expect(grid.style.transform).toBe('');
  expect(tree.root.findAllByType('canvas')).toHaveLength(0);
  expect(tree.root.findByType('video').props.streamUrl).toBe(tiles[4].hlsUrl);
});
