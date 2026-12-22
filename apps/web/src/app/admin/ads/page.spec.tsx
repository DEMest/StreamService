import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { panelPages } from '@/lib/sections';
import AdminAdsPage from './page';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({
  usePathname: () => '/admin/ads',
  useRouter: () => ({}),
}));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

let client: QueryClient;
let tree: ReactTestRenderer;
const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(10); });
const ad = { id: 'one', title: 'Кубок', targetUrl: 'https://example.com', isActive: true };

function render(role: 'superadmin' | 'ad_manager') {
  client.setQueryData(['me'], { role });
  client.setQueryData(['admin-ads'], [ad]);
  act(() => { tree = create(<QueryClientProvider client={client}><AdminAdsPage /></QueryClientProvider>); });
}

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('в рекламе администратору доступны все разделы из его профиля', () => {
  render('superadmin');
  const nav = tree.root.findByProps({ 'aria-label': 'Разделы кабинета' });
  expect(nav.findAllByType('a').map(link => link.props.href)).toEqual(panelPages.map(page => page.path));
  expect(nav.findByProps({ 'aria-current': 'page' }).props.href).toBe('/admin/ads');
});

it('менеджер рекламы видит свой профиль без ссылок в закрытые разделы администратора', () => {
  render('ad_manager');
  const links = tree.root.findAllByType('a').map(link => link.props.href);
  expect(links).toContain('/admin/ads/profile');
  for (const page of panelPages.filter(page => page.path !== '/admin/ads')) {
    expect(links).not.toContain(page.path);
  }
});

it('после ошибки изменения объявления сохраняет черновик до успешной повторной отправки', async () => {
  const patch = jest.spyOn(api, 'patch').mockRejectedValueOnce(new Error('Ошибка сохранения')).mockResolvedValueOnce({});
  jest.spyOn(api, 'get').mockResolvedValue([{ ...ad, title: 'Кубок клуба' }]);
  render('ad_manager');
  const title = () => tree.root.findByProps({ placeholder: 'Заголовок' });
  const submit = () => act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  act(() => tree.root.findAllByType('button').find(button => button.children.includes('Изменить'))!.props.onClick());
  act(() => title().props.onChange({ target: { value: 'Кубок клуба' } }));
  submit();
  await flush();
  expect(tree.root.findByProps({ role: 'alert' }).children).toContain('Ошибка сохранения');
  expect(title().props.value).toBe('Кубок клуба');
  submit();
  await flush();
  expect(patch).toHaveBeenLastCalledWith('/v1/admin/ads/one', expect.objectContaining({ title: 'Кубок клуба' }));
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(tree.root.findByType('h2').children).toContain('Кубок клуба');
});
