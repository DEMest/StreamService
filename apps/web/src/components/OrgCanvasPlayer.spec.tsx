import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { OrgCanvasPlayer } from './OrgCanvasPlayer';

jest.mock('hls.js', () => ({ isSupported: () => false }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

const tiles = ['А', 'Б'].map(name => ({
  streamSlug: name, streamName: 'Ковёр ' + name, hlsUrl: '/test.m3u8',
}));
let tree: ReactTestRenderer;
let resize: ResizeObserverCallback;
const outer = {};
const frame = { appendChild: jest.fn() };
const createVideo = () => Object.assign(new EventTarget(), { style: { opacity: '' }, canPlayType: () => '' });
const button = (label: string) => tree.root.findAllByType('button').find(b => b.children.includes(label))!;

beforeEach(() => {
  frame.appendChild.mockClear();
  Object.assign(globalThis, {
    document: Object.assign(new EventTarget(), { createElement: createVideo }),
    window: new EventTarget(),
    ResizeObserver: class {
      constructor(cb: ResizeObserverCallback) { resize = cb; }
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  });
  act(() => {
    tree = create(<OrgCanvasPlayer tiles={tiles} />, {
      createNodeMock: ({ props }) => 'data-player-full' in props ? outer : props.style?.aspectRatio ? frame : {},
    });
  });
});

afterEach(() => {
  act(() => tree.unmount());
  for (const key of ['document', 'window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    Reflect.deleteProperty(globalThis, key);
  }
});

it('при повороте раскладывает камеры по доступному экрану и сохраняет видео и громкость', () => {
  function dimensions(width: number, height: number) {
    act(() => resize([{ target: outer, contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver));
  }
  const aspect = () => tree.root.findByType('canvas').parent!.props.style.aspectRatio;
  dimensions(390, 844);
  expect(aspect()).toBeLessThan(1);
  act(() => tree.root.findByProps({ 'aria-label': 'Громкость · Ковёр Б' }).props.onChange({ target: { value: '75' } }));
  act(() => button('Весь экран').props.onClick({ stopPropagation() {} }));
  dimensions(568, 320);
  expect(aspect()).toBeGreaterThan(3);
  act(() => button('Свернуть').props.onClick({ stopPropagation() {} }));
  dimensions(390, 844);
  expect(aspect()).toBeLessThan(1);
  expect(frame.appendChild).toHaveBeenCalledTimes(2);
  expect(frame.appendChild.mock.calls[1][0].volume).toBe(.75);
});

it('если браузер не поддерживает нативный fullscreen, выбранная камера остаётся на холсте', async () => {
  await act(async () => {
    tree.root.findByProps({ 'aria-label': 'Развернуть камеру · Ковёр А' }).props.onClick({ stopPropagation() {} });
  });
  expect(tree.root.findByProps({ 'data-player-full': true })).toBeDefined();
  expect(frame.appendChild.mock.calls[0][0].style.opacity).toBe('0');
  expect(button('К сетке')).toBeDefined();
});
