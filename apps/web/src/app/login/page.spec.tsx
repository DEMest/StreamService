import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import LoginPage from './page';

const mockHeaders = new Headers();
jest.mock('next/headers', () => ({ headers: () => mockHeaders }));
jest.mock('next/link', () => 'a');
jest.mock('@/components/Header', () => ({ Header: () => <header /> }));
jest.mock('@/components/catalog/useCatalog', () => ({ useCatalogDesktop: () => true }));
jest.mock('@phosphor-icons/react', () => ({
  Eye: 'svg', EyeSlash: 'svg', Warning: 'svg', Broadcast: 'svg', VideoCamera: 'svg', ChatCircle: 'svg', Archive: 'svg',
}));

const replace = jest.fn();
const post = jest.spyOn(api, 'post');
let tree: ReactTestRenderer;
beforeEach(() => {
  replace.mockReset();
  post.mockReset();
  Object.assign(globalThis, { window: { location: { replace } } });
});
afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'window');
});
afterAll(() => post.mockRestore());

async function login(host: string, role: string | null) {
  mockHeaders.set('host', host);
  if (role) post.mockResolvedValueOnce({ role });
  else post.mockRejectedValueOnce(new ApiRequestError(401, undefined, 'Invalid credentials'));
  act(() => { tree = create(<LoginPage />); });
  act(() => {
    tree.root.findByProps({ id: 'login' }).props.onChange({ target: { value: 'test-login' } });
    tree.root.findByProps({ type: 'password' }).props.onChange({ target: { value: 'test-input' } });
  });
  await act(async () => { await tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }); });
}

it('служебная форма запрашивает только служебные сессии и объясняет отказ', async () => {
  await login('admin.example.test', null);
  expect(post).toHaveBeenCalledWith('/v1/auth/login', expect.objectContaining({ staffOnly: true }));
  expect(replace).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('Студию');
  expect(tree.root.findByProps({ type: 'password' }).props.value).toBe('');
});

it.each([
  ['admin.example.test', 'org_admin'],
  ['ads.example.test', 'org_admin'],
  ['ads.example.test', 'account'],
])('при входе на %s с ролью %s предлагает профиль без повторного редиректа', async (host, role) => {
  await login(host, role);
  expect(replace).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('профил');
  expect(tree.root.findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findByProps({ type: 'password' }).props.value).toBe('');
});

it.each([
  ['example.test', 'org_admin', '/dashboard'],
  ['admin.example.test', 'superadmin', '/admin'],
  ['ads.example.test', 'ad_manager', '/admin/ads'],
])('после входа на %s с ролью %s открывает %s', async (host, role, target) => {
  await login(host, role);
  expect(replace).toHaveBeenCalledWith(target);
  expect(post.mock.calls[0][1]).toEqual({
    login: 'test-login', password: 'test-input', ...(role !== 'org_admin' && { staffOnly: true }),
  });
});

it.each([
  ['/dashboard/events/cup-12/secretary', '/dashboard/events/cup-12/secretary'],
  ['/dashboard/events/cup-12', '/'],
  ['/dashboard/events/cup-12/secretary/settings', '/'],
  ['//other.test/dashboard/events/cup-12/secretary', '/'],
])('ограничивает возврат по next=%s страницей пульта', async (next, expected) => {
  window.location.search = `?next=${encodeURIComponent(next)}`;
  await login('example.test', 'account');
  expect(replace).toHaveBeenCalledWith(expected);
});

it.each([
  ['example.test', 'Desktop', 1],
  ['example.test', 'iPhone', 0],
  ['admin.example.test', 'Desktop', 0],
  ['ads.example.test', 'Desktop', 0],
] as const)('показывает зрительскую навигацию только на публичном десктопе (%s, %s)', (host, agent, count) => {
  mockHeaders.set('host', host);
  mockHeaders.set('user-agent', agent);
  act(() => { tree = create(<LoginPage />); });
  expect(tree.root.findAllByType('header')).toHaveLength(count);
});
