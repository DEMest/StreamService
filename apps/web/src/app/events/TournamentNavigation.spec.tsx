import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { Header } from '@/components/Header';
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
const bottom = () => tree.root.findByProps({ 'aria-label': 'Мобильная навигация' });
const actions = () => tree.root.findByProps({ className: 'mobile-actions lg:hidden' });
const desktop = () => tree.root.findByProps({ 'aria-label': 'Основные разделы' });

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(globalThis, { window: { location: { search: '' }, matchMedia: () => new EventTarget() } });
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
        {headerOnly ? <Header /> : <EventsLayout><main /></EventsLayout>}
      </QueryClientProvider>,
    );
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
}

it.each([
  ['/', 'Главная'], ['/events', 'Турниры'], ['/events/cup', 'Турниры'], ['/events/cup/scoreboard', 'Турниры'],
  ['/events/cup/multiview', 'Эфир'], ['/streams', 'Эфир'], ['/watch/club/mat', 'Эфир'],
  ['/watch/club/archive', 'Архив'], ['/archive', 'Архив'], ['/watch/club/mat/archive', 'Архив'],
  ['/map', 'Ещё'], ['/athletes/one', 'Ещё'], ['/organizations', 'Ещё'], ['/faq', 'Ещё'],
])('одна нижняя панель на %s с активной вкладкой %s', async (path, label) => {
  await render(path);
  expect(tree.root.findAllByType('header')).toHaveLength(1);
  expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
  expect(bottom().findAllByType('a').map(t => t.props.href)).toEqual(['/', '/events', '/streams', '/archive']);
  expect(bottom().findByProps({ 'aria-current': 'page' }).children).toContain(label);
  expect(bottom().findAllByType('a').every(link => link.props.prefetch === false)).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/auth/me', expect.objectContaining({ signal: expect.anything() }));
});

it('раскрывает дополнительные разделы, подсвечивает текущий и закрывает панель при переходе', async () => {
  await render('/athletes/one');
  const more = bottom().findByType('button');
  act(() => more.props.onClick({ currentTarget: { focus: jest.fn() } }));
  const sheet = tree.root.findByType('dialog');
  expect(sheet.findAllByType('a').map(link => link.props.href)).toEqual(['/map', '/athletes', '/organizations', '/faq', '/login']);
  expect(sheet.findByProps({ 'aria-current': 'page' }).props.href).toBe('/athletes');
  act(() => sheet.findByProps({ href: '/faq' }).props.onClick({}));
  expect(more.props['aria-expanded']).toBe(false);
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});

it.each([
  ['superadmin', '/admin'], ['ad_manager', '/admin/ads'], ['org_admin', '/dashboard'], ['account', undefined],
] as const)('показывает в шапке только доступные разделы для %s', async (role, home) => {
  get.mockResolvedValue({ role });
  await render('/profile');
  expect(actions().findAllByType('a').map(t => t.props.href)).toEqual([home, '/search', '/profile'].filter(Boolean));
  expect(actions().findByProps({ 'aria-current': 'page' }).props.href).toBe('/profile');
  expect(get).toHaveBeenCalledTimes(1);
});

it('после разового 429 возвращает вкладку Студии без перезагрузки', async () => {
  get.mockRejectedValueOnce(new ApiRequestError(429, undefined, 'busy')).mockResolvedValue({ role: 'org_admin' });
  await render('/events/cup');
  expect(get).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
  expect(get).toHaveBeenCalledTimes(2);
  expect(actions().findByProps({ href: '/dashboard' }).children).toContain('Студия');
});

it.each([true, false])('даже из турнира (isLive=%s) вкладка ведёт к списку стримов', async isLive => {
  client.setQueryData(['public-event', 'cup'], { isLive });
  await render('/events/cup');
  expect(bottom().findByProps({ href: '/streams' }).children).toContain('Эфир');
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([false, true])('доступ исполнителя к турнирам с учётом выбора контекста (%s)', async needsContextSelection => {
  get.mockResolvedValue({ role: 'account', account: { hasDelegatedEvents: true, needsContextSelection } });
  await render('/dashboard/events/cup', true);
  expect(actions().findAllByProps({ href: '/dashboard/events' })).toHaveLength(needsContextSelection ? 0 : 1);
  if (!needsContextSelection) expect(actions().findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/events');
  expect(actions().findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
});

it('в шапке каталога выводит спортсменов между картой и трансляциями и сохраняет организации в меню', async () => {
  await render('/athletes', true);
  const links = desktop();
  expect(links.findAllByType('a').map(link => link.props.href)).toEqual([
    '/', '/events', '/map', '/athletes', '/streams', '/archive', '/search',
  ]);
  expect(links.findByProps({ 'aria-current': 'page' }).props.href).toBe('/athletes');
  act(() => links.findByType('button').props.onClick());
  expect(links.findByProps({ href: '/organizations' })).toBeDefined();
});

it('в Safari потеря фокуса без relatedTarget сохраняет пункт «Ещё» до клика', async () => {
  await render('/', true);
  const menu = tree.root.findByProps({ className: 'catalog-nav-more' });
  act(() => menu.findByType('button').props.onClick());
  act(() => menu.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null }));
  act(() => menu.findByProps({ href: '/faq' }).props.onClick());
  expect(menu.findByType('button').props['aria-expanded']).toBe(false);
});

it.each([
  ['/', '/'], ['/streams', '/streams'], ['/watch/club/mat', '/streams'],
  ['/watch/club/archive', '/archive'], ['/watch/club/mat/archive', '/archive'],
  ['/watch/club', '/organizations'], ['/organizations', '/organizations'], ['/faq', '/faq'],
])('в единой шапке зрителя на %s выделяет раздел %s', async (path, active) => {
  await render(path, true);
  const links = desktop();
  const more = links.findByType('button');
  expect(more.props['aria-expanded']).toBe(false);
  act(() => more.props.onClick());
  expect(links.findByProps({ 'aria-current': 'page' }).props.href).toBe(active);
  act(() => tree.root.findByType('header').props.onKeyDown({ key: 'Escape' }));
  expect(more.props['aria-expanded']).toBe(false);
});

it.each(['/dashboard', '/dashboard/streams/one', '/dashboard/events/cup', '/dashboard/scoreboard'])(
  'в общей навигации на %s выделяет Студию и оставляет доступ к странице организации',
  async path => {
    get.mockResolvedValue({ role: 'org_admin', orgSlug: 'club' });
    await render(path, true);
    const links = desktop();
    expect(actions().findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard');
    expect(tree.root.findByProps({ href: '/watch/club' })).toBeDefined();
    expect(links.findByProps({ href: '/athletes' })).toBeDefined();
    act(() => links.findByType('button').props.onClick());
    expect(links.findByProps({ href: '/organizations' })).toBeDefined();
  },
);

it('оставляет на пульте личного аккаунта переход в профиль без доступа в Студию', async () => {
  get.mockResolvedValue({ role: 'account' });
  await render('/dashboard/events/cup/secretary', true);
  expect(actions().findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/dashboard/events' })).toHaveLength(0);
});

it.each(['/admin', '/admin/ads'])('оставляет отдельную шапку кабинета на %s', async path => {
  await render(path, true);
  expect(tree.root.findByType('header').props['data-catalog-header']).toBeUndefined();
  expect(tree.root.findByProps({ href: '/organizations' })).toBeDefined();
});
