import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { Header } from '@/components/Header';
import StudioLayout from '@/app/dashboard/layout';
import EventsLayout from './layout';

let mockPath: string;
jest.mock('next/navigation', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({}),
  useParams: () => ({ streamSlug: mockPath.split('/')[3] }),
}));
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const studioNav = () => tree.root.findByProps({ 'aria-label': 'Разделы Студии' });
const openAccount = () => act(() => tree.root.findByProps({ 'aria-label': 'Меню профиля' }).props.onClick());
const navigation = () => tree.root.findByProps({ 'aria-label': 'Основные разделы' });

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: { search: '' }, matchMedia: () => new EventTarget() }) });
  get.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function render(path: string, headerOnly = false) {
  mockPath = path;
  await act(async () => {
    tree = create(
      <QueryClientProvider client={client}>
        {path.startsWith('/dashboard') ? <StudioLayout><div /></StudioLayout> :
          headerOnly ? <Header /> : <EventsLayout><main /></EventsLayout>}
      </QueryClientProvider>,
    );
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
}

it.each([
  ['/', 'Афиша'], ['/events', 'Турниры'], ['/events/cup', 'Турниры'], ['/events/cup/scoreboard', 'Турниры'],
  ['/events/cup/multiview', 'Эфир'], ['/streams', 'Эфир'], ['/watch/club/mat', 'Эфир'],
  ['/watch/club/archive', 'Архив'], ['/archive', 'Архив'], ['/watch/club/mat/archive', 'Архив'],
  ['/watch/club', 'Ещё'], ['/more', 'Ещё'], ['/map', 'Ещё'], ['/athletes/one', 'Спортсмены'], ['/organizations', 'Ещё'], ['/faq', 'Ещё'],
])('единая навигация на %s с активной вкладкой %s', async (path, label) => {
  await render(path);
  expect(tree.root.findAllByType('header')).toHaveLength(1);
  expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
  expect(navigation().findAllByType('a').map(t => t.props.href)).toEqual(['/', '/events', '/streams', '/archive', '/athletes', '/more']);
  expect(navigation().findByProps({ 'aria-current': 'page' }).props['aria-label']).toBe(label);
  expect(navigation().findAllByType('a').every(link => link.props.prefetch === false)).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/auth/me', expect.objectContaining({ signal: expect.anything() }));
});

it.each([
  ['superadmin', '/profile/panel?to=/admin'], ['ad_manager', '/profile/panel?to=/admin/ads'], ['org_admin', '/dashboard'], ['account', undefined],
] as const)('показывает в шапке только доступные разделы для %s', async (role, home) => {
  get.mockResolvedValue({ role });
  await render('/profile');
  expect(tree.root.findByProps({ className: 'af-actions' }).findAllByType('a').map(t => t.props.href))
    .toEqual([home, '/search', '/more?tab=saved'].filter(Boolean));
  expect(navigation().findByProps({ 'aria-current': 'page' }).props.href).toBe('/more');
  expect(get).toHaveBeenCalledTimes(1);
});

it('после разового 429 возвращает вкладку Студии без перезагрузки', async () => {
  get.mockRejectedValueOnce(new ApiRequestError(429, undefined, 'busy')).mockResolvedValue({ role: 'org_admin' });
  await render('/events/cup');
  expect(get).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
  expect(get).toHaveBeenCalledTimes(2);
  expect(tree.root.findByProps({ href: '/dashboard' }).children).toContain('Студия');
});

it.each([true, false])('даже из турнира (isLive=%s) вкладка ведёт к списку стримов', async isLive => {
  client.setQueryData(['public-event', 'cup'], { isLive });
  await render('/events/cup');
  expect(navigation().findByProps({ href: '/streams' }).props['aria-label']).toBe('Эфир');
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([false, true])('доступ исполнителя к турнирам с учётом выбора контекста (%s)', async needsContextSelection => {
  get.mockResolvedValue({ role: 'account', account: { hasDelegatedEvents: true, needsContextSelection } });
  await render('/dashboard/events/cup');
  expect(tree.root.findAllByProps({ href: '/dashboard/events' })).toHaveLength(needsContextSelection ? 0 : 1);
  if (!needsContextSelection) expect(studioNav().findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/events');
  openAccount();
  expect(tree.root.findByProps({ id: 'studio-account-menu' }).findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
});

it('закрывает меню профиля после выбора обратной связи', async () => {
  await render('/dashboard');
  const menu = tree.root.findByProps({ className: 'studio-account' });
  openAccount();
  const feedback = menu.findAllByType('button').find(button => button.children.includes('Обратная связь'))!;
  act(() => feedback.props.onClick());
  expect(menu.findByProps({ 'aria-label': 'Меню профиля' }).props['aria-expanded']).toBe(false);
});

it.each([
  ['/dashboard', '/dashboard'],
  ['/dashboard/streams/one', '/dashboard'],
  ['/dashboard/events/cup', '/dashboard/events'],
  ['/dashboard/scoreboard', '/dashboard/events'],
])('в Студии на %s одно меню, активный раздел и доступ к странице организации', async (path, active) => {
  get.mockResolvedValue({ role: 'org_admin', orgSlug: 'club' });
  await render(path);
  expect(tree.root.findAllByType('header')).toHaveLength(1);
  expect(tree.root.findAllByType('nav')).toHaveLength(1);
  expect(tree.root.findAllByProps({ 'data-phone-tabs': true })).toHaveLength(0);
  expect(studioNav().findByProps({ 'aria-current': 'page' }).props.href).toBe(active);
  openAccount();
  expect(tree.root.findByProps({ href: '/watch/club' })).toBeDefined();
  expect(tree.root.findByProps({ href: '/more' })).toBeDefined();
});

it('оставляет на пульте личного аккаунта переход в профиль без доступа в Студию', async () => {
  get.mockResolvedValue({ role: 'account' });
  await render('/dashboard/events/cup/secretary');
  expect(studioNav().findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/dashboard/events' })).toHaveLength(0);
});

it.each(['/admin', '/admin/ads'])('оставляет отдельную шапку кабинета на %s', async path => {
  await render(path, true);
  expect(tree.root.findByType('header').props['data-catalog-header']).toBeUndefined();
  expect(tree.root.findByProps({ href: '/organizations' })).toBeDefined();
});

it.each([
  ['superadmin', '/admin', '/admin/profile'],
  ['ad_manager', '/admin/ads', '/admin/ads/profile'],
])('обе кнопки профиля %s остаются в служебном кабинете', async (role, current, profile) => {
  get.mockResolvedValue({ role });
  await render(current, true);
  expect(tree.root.findAllByProps({ 'aria-label': 'Профиль' }).map(a => a.props.href)).toEqual([profile, profile]);
});
