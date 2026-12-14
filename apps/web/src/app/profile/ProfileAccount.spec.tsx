import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { LEGAL } from '@/lib/legal';
import { ProfileAccount } from './ProfileAccount';

jest.mock('next/link', () => 'next-link');
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const guest = new ApiRequestError(401, undefined, 'Войдите');
const account = {
  id: 'a', organizations: [{ id: 'org', name: 'Школа' }], needsConsent: false,
  needsContextSelection: false, consentVersion: LEGAL.version,
};
const identity = { displayName: 'Ольга', email: 'test@example.invalid', avatarUrl: '/api/v1/me/avatar' };
const personal = { role: 'account', sub: 'a', account };
const organization = { ...personal, role: 'org_admin', orgId: 'org', orgSlug: 'school' };

let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const byText = (text: string) => tree.root.findAllByType('button').find(node => node.children.includes(text))!;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  get.mockReset();
  post.mockReset().mockResolvedValue({});
  Object.assign(globalThis, { window: { location: { pathname: '/profile' } } });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render() {
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><ProfileAccount /></QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(1);
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
}

it('предлагает войти гостю, при сбое проверки сессии предлагает повторить', async () => {
  get.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(guest);
  await render();
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  await act(async () => { byText('Повторить').props.onClick(); await jest.advanceTimersByTimeAsync(5); });
  expect(byText('Войти')).toBeDefined();
  expect(tree.root.findByProps({ name: 'password' }).props.type).toBe('password');
  expect(post).not.toHaveBeenCalled();
});

it.each([
  ['superadmin', '/admin', 'Управление организациями'],
  ['ad_manager', '/admin/ads', 'Управление рекламой'],
])('открывает кабинет для %s обычной ссылкой с переходом между доменами', async (role, href, label) => {
  get.mockResolvedValue({ sub: 'user', role });
  await render();
  const link = tree.root.findByProps({ href });
  expect(link.type).toBe('a');
  expect(link.children).toContain(label);
  expect(tree.root.findByProps({ href: '/login' }).children).toContain('Войти как организация');
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
});

it('показывает Студию организации с обычным логином без повторного входа', async () => {
  get.mockResolvedValue({ role: 'org_admin', sub: 'org', orgId: 'org', orgSlug: 'school' });
  await render();
  expect(tree.root.findByProps({ href: '/dashboard' }).children).toContain('Студия');
  expect(tree.root.findByProps({ href: '/watch/school' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/admin' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/admin/ads' })).toHaveLength(0);
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
});

it('получает явное согласие до запроса профиля и предлагает выбрать контекст', async () => {
  const needsContext = { ...account, needsContextSelection: true };
  get.mockResolvedValueOnce({ ...personal, account: { ...needsContext, needsConsent: true } })
    .mockResolvedValueOnce({ ...personal, account: needsContext });
  await render();
  expect(get).toHaveBeenCalledTimes(1);
  expect(tree.root.findByProps({ type: 'checkbox' }).props.required).toBe(true);
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(post).toHaveBeenCalledWith('/v1/auth/consent', { consent: true, consentVersion: LEGAL.version });
  expect(byText('Личный профиль').props.disabled).toBe(false);
  expect(byText('Школа').props.disabled).toBe(false);
  expect(get).toHaveBeenCalledTimes(2);
});

it('показывает имя и фото, обновляет роль после выбора организации и очищает данные при выходе', async () => {
  let user: typeof personal | null = personal;
  get.mockImplementation(async path => {
    if (path === '/v1/me') return identity;
    if (!user) throw guest;
    return user;
  });
  await render();
  expect(tree.root.findByType('img').props.src).toBe(identity.avatarUrl);
  expect(tree.root.findAllByType('p').some(node => node.children.includes(identity.displayName))).toBe(true);
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  user = organization;
  await act(async () => { byText('Школа').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/context', { orgId: 'org' });
  expect(tree.root.findByProps({ href: '/dashboard' }).children).toContain('Студия');
  expect(tree.root.findByProps({ href: '/watch/school' })).toBeDefined();
  user = null;
  await act(async () => { byText('Выйти').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/logout', {});
  expect(byText('Войти')).toBeDefined();
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(client.getQueryData(['account-profile', 'a'])).toBeUndefined();
});
