import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { isPhoneBrowser } from '@/lib/phone';
import PageError from './error';

jest.mock('@/lib/phone', () => ({ isPhoneBrowser: jest.fn() }));

const reload = jest.fn();
const stored = new Map<string, string>();
let tree: ReactTestRenderer;

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(isPhoneBrowser).mockReturnValue(true);
  reload.mockClear();
  stored.clear();
  Object.assign(globalThis, {
    window: { location: { pathname: '/streams', href: 'https://example.test/streams', reload }, setTimeout, clearTimeout },
    sessionStorage: { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored) },
  });
});

afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  jest.useRealTimers();
});

function render(name = 'ChunkLoadError') {
  const error = Object.assign(new Error(), { name });
  act(() => { tree = create(<PageError error={error} />); });
}

it('после сбоя чанка даёт запросам завершиться, при повторном отказе ждёт ручного обновления', () => {
  render();
  expect(tree.root.findByProps({ role: 'status' })).toBeDefined();
  act(() => jest.advanceTimersByTime(1_999));
  expect(reload).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(reload).toHaveBeenCalledTimes(1);

  act(() => tree.unmount());
  render();
  act(() => jest.runAllTimers());
  expect(reload).toHaveBeenCalledTimes(1);
  act(() => tree.root.findByType('button').props.onClick());
  expect(reload).toHaveBeenCalledTimes(2);
});

it.each(['getItem', 'setItem'] as const)('при запрете sessionStorage.%s оставляет ручное обновление', method => {
  sessionStorage[method] = () => { throw new Error('denied'); };
  render();
  act(() => jest.runAllTimers());
  expect(reload).not.toHaveBeenCalled();
  expect(tree.root.findByType('button')).toBeDefined();
});

it('при переходе по другому адресу отменяет повтор', () => {
  render();
  window.location.href = 'https://example.test/profile';
  act(() => jest.runAllTimers());
  expect(reload).not.toHaveBeenCalled();
  expect(stored.size).toBe(0);
});

it.each([
  ['Error', '/streams', true],
  ['ChunkLoadError', '/dashboard', true],
  ['ChunkLoadError', '/profile', false],
] as const)('оставляет ручное обновление для %s на %s (телефон %s)', (name, path, phone) => {
  window.location.pathname = path;
  jest.mocked(isPhoneBrowser).mockReturnValue(phone);
  render(name);
  act(() => jest.runAllTimers());
  expect(reload).not.toHaveBeenCalled();
  expect(tree.root.findByType('button')).toBeDefined();
});

it.each(['/map', '/archive'])('восстанавливает %s на телефоне после ошибки чанка', path => {
  window.location.pathname = path;
  window.location.href = 'https://example.test' + path;
  render();
  act(() => jest.runAllTimers());
  expect(reload).toHaveBeenCalledTimes(1);
});
