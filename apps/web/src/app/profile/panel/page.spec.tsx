import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { OpenPanel } from './OpenPanel';
import PanelPage from './page';

jest.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));

const replace = jest.fn();
beforeEach(() => {
  replace.mockReset();
  Object.assign(globalThis, { window: { location: { replace } } });
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
});

it.each([
  ['/admin/feedback', 'https://admin.example.test'],
  ['/admin/ads', 'https://ads.example.test'],
])('открывает %s на домене сессии, передавая только одноразовый код в POST', async (path, origin) => {
  const ticket = 'a'.repeat(43);
  const post = jest.spyOn(api, 'post').mockResolvedValue({ ticket, origin });
  const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
  await act(async () => { create(<OpenPanel path={path} />); });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][0]).toBe('/v1/auth/panel-ticket');
  expect(send).toHaveBeenCalledWith(origin + '/api/v1/auth/panel-enter', expect.objectContaining({
    method: 'POST', credentials: 'include', redirect: 'error', body: ticket,
  }));
  expect(replace).toHaveBeenCalledWith(origin + path);
});

it.each(['//other.test', '/admin/../profile', '/admin/ads?next=/login', '/dashboard'])(
  'возвращает в профиль при недопустимом адресе %s', to => {
    expect(() => PanelPage({ searchParams: { to } })).toThrow('/profile');
  },
);

it('при отказе обмена возвращает к профилю без перехода на вторую форму', async () => {
  jest.spyOn(api, 'post').mockResolvedValue({ ticket: 'a'.repeat(43), origin: 'https://ads.example.test' });
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }));
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<OpenPanel path="/admin/ads" />); });
  expect(replace).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ href: '/profile' }).children).toContain('Вернуться в профиль');
  expect(tree.root.findAllByType('form')).toHaveLength(0);
});
