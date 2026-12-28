import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import LoginPage from './page';

const mockHeaders = new Headers();
jest.mock('next/headers', () => ({ headers: () => mockHeaders }));
jest.mock('next/link', () => 'a');
jest.mock('@/components/Header', () => ({ Header: () => <header data-public /> }));
jest.mock('@phosphor-icons/react', () => ({ Eye: 'svg', EyeSlash: 'svg' }));

const password = { value: '' };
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

async function login(host: string, role: string | null, account?: object) {
  mockHeaders.set('host', host);
  if (role) post.mockResolvedValueOnce({ role, account });
  else post.mockRejectedValueOnce(new ApiRequestError(401, undefined, 'Invalid credentials'));
  act(() => { tree = create(<LoginPage />); });
  const data = new FormData();
  password.value = 'test-input';
  data.set('login', ' test-login ');
  data.set('password', password.value);
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    await act(async () => { await tree.root.findByType('form').props.onSubmit({
      preventDefault: jest.fn(), currentTarget: { elements: { namedItem: () => password } },
    }); });
  } finally {
    formData.mockRestore();
  }
}

it('служебная форма запрашивает только служебные сессии и объясняет отказ', async () => {
  await login('admin.example.test', null);
  expect(post).toHaveBeenCalledWith('/v1/auth/sign-in/start', expect.objectContaining({ staffOnly: true }));
  expect(replace).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('логин');
  expect(password.value).toBe('');
});

it.each([
  ['admin.example.test', 'org_admin'],
  ['ads.example.test', 'org_admin'],
  ['ads.example.test', 'account'],
])('при входе на %s с ролью %s предлагает профиль без повторного редиректа', async (host, role) => {
  await login(host, role);
  expect(replace).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('профил');
  expect(password.value).toBe('');
});

it.each([
  ['example.test', 'org_admin', '/profile'],
  ['example.test', 'superadmin', '/profile'],
  ['example.test', 'ad_manager', '/profile'],
  ['admin.example.test', 'superadmin', '/admin/profile'],
  ['ads.example.test', 'ad_manager', '/admin/ads/profile'],
])('после входа на %s с ролью %s открывает %s', async (host, role, target) => {
  await login(host, role);
  expect(post).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith(target);
  expect(post.mock.calls[0][1]).toEqual({
    login: 'test-login', password: 'test-input', ...(host !== 'example.test' && { staffOnly: true }),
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
  ['example.test', 'iPhone', 1],
  ['admin.example.test', 'Desktop', 0],
  ['ads.example.test', 'Desktop', 0],
] as const)('показывает зрительскую навигацию только на публичном домене (%s, %s)', (host, agent, count) => {
  mockHeaders.set('host', host);
  mockHeaders.set('user-agent', agent);
  act(() => { tree = create(<LoginPage />); });
  expect(tree.root.findAllByProps({ 'data-public': true })).toHaveLength(count);
  expect(tree.root.findByType('main').parent?.props.className).toContain('viewer-login');
  expect(JSON.stringify(tree.toJSON())).not.toContain('В Студию через профиль');
});

it('суперадмин при входе на домене рекламы получает профиль со всеми разделами', async () => {
  post.mockResolvedValue({ origin: 'https://admin.example.test', ticket: 'x'.repeat(43) });
  const exchange = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
  try {
    await login('ads.example.test', 'superadmin');
    expect(replace).toHaveBeenCalledWith('https://admin.example.test/admin/profile');
    expect(post.mock.calls.map(([path]) => path)).toEqual(['/v1/auth/sign-in/start', '/v1/auth/panel-ticket']);
  } finally {
    exchange.mockRestore();
  }
});

it('перед переходом к пульту требует согласия в профиле', async () => {
  window.location.search = '?next=/dashboard/events/cup-12/secretary';
  await login('example.test', 'account', { needsConsent: true });
  expect(replace).toHaveBeenCalledWith('/profile');
});

it.each([
  ['admin.example.test', false, 'superadmin', '/admin/profile'],
  ['example.test', true, 'account', '/dashboard/events/cup-12/secretary'],
] as const)('на %s принимает шестизначный код с начальным нулём до перехода', async (host, canTrust, role, target) => {
  window.location.search = '?next=/dashboard/events/cup-12/secretary';
  const challengeId = 'c'.repeat(43);
  post.mockResolvedValueOnce({ challengeId, canTrust, maskedEmail: 'v***@example.test',
    expiresAt: new Date(Date.now() + 300_000).toISOString(), resendAt: new Date(Date.now() + 60_000).toISOString() });
  await login(host, role);
  expect(replace).not.toHaveBeenCalled();
  expect(password.value).toBe('');
  const input = tree.root.findByProps({ name: 'code' });
  expect(input.props).toMatchObject({ inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6 });
  const trust = tree.root.findAllByProps({ name: 'trust' });
  expect(trust).toHaveLength(canTrust ? 1 : 0);
  expect(trust[0]?.props.defaultChecked).toBeFalsy();
  const data = new FormData();
  data.set('code', '012345');
  if (canTrust) data.set('trust', 'on');
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    await act(async () => { await tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }); });
  } finally { formData.mockRestore(); }
  expect(post).toHaveBeenLastCalledWith('/v1/auth/sign-in/verify', { challengeId, code: '012345', trust: canTrust });
  expect(replace).toHaveBeenCalledWith(target);
});

it('служебный адрес активируется отдельным кодом, входа по активации нет', async () => {
  mockHeaders.set('host', 'ads.example.test');
  act(() => { tree = create(<LoginPage />); });
  act(() => tree.root.findAllByType('button').find(node => node.children.includes('Подтвердить служебную почту'))!.props.onClick());
  const data = new FormData();
  data.set('login', 'staff');
  data.set('password', 'secret-test');
  data.set('email', 'ads@example.test');
  post.mockResolvedValueOnce({ challengeId: 'one', maskedEmail: 'a***@example.test',
    expiresAt: new Date(Date.now() + 300000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() })
    .mockResolvedValueOnce({ ok: true });
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    const submit = () => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
    await act(async () => { await submit(); });
    data.set('code', '012345');
    await act(async () => { await submit(); });
  } finally { formData.mockRestore(); }
  expect(post.mock.calls.map(([url]) => url)).toEqual(['/v1/auth/staff/activate', '/v1/auth/staff/confirm']);
  expect(post.mock.calls[1][1]).toEqual({ challengeId: 'one', code: '012345' });
  expect(replace).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain('Почта подтверждена');
});
