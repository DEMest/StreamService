import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DockMotionProvider, useDockMotion, useHeaderMotion } from './useDockMotion';

function Menu({ path, group }: { path: string; group?: string }) {
  const { nav, selected, select } = useDockMotion(path, path, group);
  return (
    <nav ref={nav} data-current={path} data-visual={selected}>
      {['/', '/archive', '/more'].map(href => (
        <a key={href} href={href} onClick={event => select(event, href)}>{href}</a>
      ))}
    </nav>
  );
}

let tree: ReactTestRenderer;
let reduced = false;
let visibleLeft = 0;
const animate = jest.fn(() => ({ cancel: jest.fn(), onfinish: null }));
const header = { toggleAttribute: jest.fn() };
const screen = (path: string) => <DockMotionProvider><Menu key={path} path={path} /></DockMotionProvider>;

beforeEach(() => {
  jest.useFakeTimers();
  reduced = false;
  animate.mockClear();
  header.toggleAttribute.mockClear();
  const window = Object.assign(new EventTarget(), { innerWidth: 390, matchMedia: () => ({ matches: reduced }) });
  Object.assign(globalThis, { window });
  act(() => {
    tree = create(screen('/'), { createNodeMock: () => {
      let moving = false;
      const rect = (left: number) => ({ left, top: 0, width: 70, height: 44 });
      return {
        animate, getBoundingClientRect: () => rect(0),
        closest: (name: string) => name === 'header' ? header : null,
        hasAttribute: () => moving,
        setAttribute: () => { moving = true; },
        removeAttribute: () => { moving = false; },
        querySelectorAll: () => [],
        querySelector: (selector: string) => {
          if (selector === '.dock-marker') return { style: {}, animate, getBoundingClientRect: () => ({ ...rect(visibleLeft), height: 41 }) };
          if (selector === '.dock-tab.active') {
            const index = ['/', '/archive', '/more'].indexOf(tree.root.findByType('nav').props['data-visual']);
            return { getBoundingClientRect: () => rect(75 * index) };
          }
          return { animate: jest.fn(() => ({ cancel: jest.fn() })) };
        },
      };
    } });
  });
});

afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});

function click(href: string, extra = {}) {
  act(() => tree.root.findByProps({ href }).props.onClick({ button: 0, ...extra }));
}

it('начинает движение сразу, а новая шапка продолжает его без повтора', () => {
  expect(animate).not.toHaveBeenCalled();
  click('/archive');
  expect(tree.root.findByType('nav').props).toMatchObject({ 'data-current': '/', 'data-visual': '/archive' });
  expect(animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ duration: expect.any(Number) }));
  act(() => jest.advanceTimersByTime(135));
  act(() => tree.update(screen('/archive')));
  expect(animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ delay: -135 }));
  expect(header.toggleAttribute).toHaveBeenLastCalledWith('data-section-enter', true);
  act(() => jest.advanceTimersByTime(750));
  act(() => tree.update(screen('/')));
  expect(animate).toHaveBeenCalledTimes(3);
});

it('при смене направления отсчитывает движение от видимой позиции', () => {
  click('/more');
  visibleLeft = 58;
  click('/archive');
  expect(animate).toHaveBeenLastCalledWith([
    expect.objectContaining({ transform: expect.stringContaining('58px') }),
    expect.anything(),
    expect.objectContaining({ transform: expect.stringContaining('75px') }),
  ], expect.anything());
  act(() => jest.advanceTimersByTime(3000));
  expect(tree.root.findByType('nav').props['data-visual']).toBe('/');
});

it('при смене набора вкладок сбрасывает незавершённый переход', () => {
  click('/more');
  expect(animate).toHaveBeenCalledTimes(1);
  act(() => tree.update(<DockMotionProvider><Menu key="/" path="/" group="studio" /></DockMotionProvider>));
  expect(tree.root.findByType('nav').props['data-visual']).toBe('/');
  expect(animate).toHaveBeenCalledTimes(1);
  act(() => tree.update(screen('/')));
  expect(tree.root.findByType('nav').props['data-visual']).toBe('/');
});

it('сохраняет обычное поведение при открытии в другой вкладке и уменьшении движения', () => {
  click('/archive', { metaKey: true });
  click('/archive', { ctrlKey: true });
  click('/more', { button: 1 });
  click('/more', { defaultPrevented: true });
  expect(tree.root.findByType('nav').props['data-visual']).toBe('/');
  reduced = true;
  click('/archive');
  act(() => tree.update(screen('/archive')));
  expect(tree.root.findByType('nav').props['data-visual']).toBe('/archive');
  expect(animate).not.toHaveBeenCalled();
});

it('при повороте сбрасывает старую геометрию, а при изменении высоты оставляет анимацию', () => {
  click('/archive');
  const marker = animate.mock.results[0].value;
  window.dispatchEvent(new Event('resize'));
  expect(marker.cancel).not.toHaveBeenCalled();
  Object.assign(window, { innerWidth: 844 });
  window.dispatchEvent(new Event('resize'));
  expect(marker.cancel).toHaveBeenCalledTimes(1);
});

function Header({ mode }: { mode: 'site' | 'studio' }) {
  return <header id={mode} ref={useHeaderMotion(mode)} />;
}

it('продолжает движение от положения кнопки после появления помощника только при смене шапки', () => {
  const view = (mode: 'site' | 'studio', key: number) =>
    <DockMotionProvider><Header key={key} mode={mode} /></DockMotionProvider>;
  let left = 210;
  const page = create(view('studio', 1), { createNodeMock: element => ({
    animate, querySelector: (selector: string) => selector === '[data-studio-switch]' ? {
      animate, getBoundingClientRect: () => ({ left: element.props.id === 'site' ? 180 : left, width: 80 }),
    } : null,
    querySelectorAll: () => [],
  }) });
  left = 158;
  act(() => page.update(view('site', 2)));
  expect(animate).toHaveBeenCalledWith([
    expect.objectContaining({ transform: 'translateX(-22px)' }), expect.anything(),
  ], expect.anything());
  act(() => page.update(view('site', 3)));
  reduced = true;
  act(() => page.update(view('studio', 4)));
  expect(animate).toHaveBeenCalledTimes(1);
  page.unmount();
});
