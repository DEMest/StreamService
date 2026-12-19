import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { Header } from '@/components/Header';
import EventsLayout from './layout';

const mockHeaders = new Headers();
let mockPath: string;
jest.mock('next/headers', () => ({ headers: () => mockHeaders }));
jest.mock('next/navigation', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({}),
  useParams: () => ({ streamSlug: mockPath.split('/')[3] }),
}));
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({
  MapTrifold: 'svg', CaretDown: 'svg',
  User: 'svg', Broadcast: 'svg', Cards: 'svg', VideoCamera: 'svg', X: 'svg', SignIn: 'svg', SignOut: 'svg',
  Monitor: 'svg', List: 'svg', ChatText: 'svg', Buildings: 'svg', MagnifyingGlass: 'svg', Megaphone: 'svg',
}));

let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const bottom = () => tree.root.findByProps({ 'aria-label': 'Навигация по турнирам' });
const burger = () => tree.root.findByProps({ id: 'site-menu' });

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockHeaders.set('user-agent', 'iPhone');
  mockHeaders.delete('sec-ch-ua-mobile');
  get.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function render(path: string, headerOnly = false, phone?: boolean) {
  mockPath = path;
  await act(async () => {
    tree = create(
      <QueryClientProvider client={client}>
        {headerOnly ? <Header phone={phone} /> : <EventsLayout><main /></EventsLayout>}
      </QueryClientProvider>,
    );
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
}

function openMenu() {
  act(() => tree.root.findByProps({ 'aria-label': 'Открыть меню' }).props.onClick());
}

it.each([
  ['/', '/', 'Лента'],
  ['/events', '/events', 'Лента'],
  ['/events/cup', '/events', 'Лента'],
  ['/events/cup/multiview', '/events', 'Эфир'],
  ['/events/cup/scoreboard', '/events', 'Лента'],
  ['/map', '/', 'Карта'],
  ['/profile', '/', 'Профиль'],
  ['/streams', '/', 'Эфир'],
  ['/watch/club/mat', '/', 'Эфир'],
])('на телефоне на %s только нижняя навигация, активная вкладка соответствует экрану',
  async (path, feedHref, current) => {
    await render(path);
    expect(tree.root.findAllByType('header')).toHaveLength(0);
    expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
    const tabs = bottom().findAllByType('a');
    expect(tabs.map(t => t.props.href)).toEqual([feedHref, '/map', '/streams', '/profile']);
    expect(tabs[1].children).toContain('Карта');
    expect(tabs[1].props.prefetch).toBe(false);
    expect(tabs[2].children).toContain('Эфир');
    expect(tabs[2].props.prefetch).toBe(false);
    expect(bottom().findAllByType('button')).toHaveLength(0);
    expect(tree.root.findAllByType('dialog')).toHaveLength(0);
    expect(bottom().findByProps({ 'aria-current': 'page' }).children).toContain(current);
    const preventDefault = jest.fn();
    act(() => tabs[1].props.onClick({ preventDefault }));
    expect(preventDefault).toHaveBeenCalledTimes(path === '/map' ? 1 : 0);
    preventDefault.mockClear();
    act(() => tabs[2].props.onClick({ preventDefault }));
    expect(preventDefault).toHaveBeenCalledTimes(path === '/streams' ? 1 : 0);
    if (path === '/' || path === '/events') {
      act(() => tabs[0].props.onClick({ preventDefault }));
      expect(preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/v1/auth/me', expect.objectContaining({ signal: expect.anything() }));
  },
);

it.each([
  ['iPhone', '?0', false], ['iPad Mobile', '', false], ['Android Tablet', '', false],
  ['Desktop', '?1', true], ['Android Mobile', '', true],
])('выбирает меню и ленту по одному признаку (%s, %s)', async (agent, hint, phone) => {
  mockHeaders.set('user-agent', agent);
  mockHeaders.set('sec-ch-ua-mobile', hint);
  await render('/events');
  if (!phone) {
    openMenu();
    expect(burger().findByProps({ href: '/' }).children).toEqual(['Главная']);
    expect(burger().findByProps({ 'aria-current': 'page' }).props.href).toBe('/events');
  } else {
    expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
  }
  expect(tree.root.findAllByProps({ 'aria-label': 'Навигация по турнирам' })).toHaveLength(phone ? 1 : 0);
});

it.each([
  ['superadmin', ['/events', '/map', '/streams', '/profile', '/admin']],
  ['ad_manager', ['/events', '/map', '/streams', '/profile', '/admin/ads']],
  ['org_admin', ['/events', '/map', '/streams', '/profile', '/dashboard']],
  ['account', ['/events', '/map', '/streams', '/profile']],
] as const)('показывает внизу только доступные разделы для %s', async (role, links) => {
  get.mockResolvedValue({ role });
  await render('/events');
  expect(bottom().findAllByType('a').map(link => link.props.href)).toEqual(links);
  expect(get).toHaveBeenCalledTimes(1);
});

it('после разового 429 возвращает вкладку Студии без перезагрузки', async () => {
  get.mockRejectedValueOnce(new ApiRequestError(429, undefined, 'busy')).mockResolvedValue({ role: 'org_admin' });
  await render('/events/cup');
  expect(get).toHaveBeenCalledTimes(1);
  await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
  expect(get).toHaveBeenCalledTimes(2);
  expect(bottom().findByProps({ href: '/dashboard' }).children).toContain('Студия');
});

it.each([true, false])('даже из турнира (isLive=%s) вкладка ведёт к списку стримов', async isLive => {
  client.setQueryData(['public-event', 'cup'], { isLive });
  await render('/events/cup');
  expect(bottom().findByProps({ href: '/streams' }).children).toContain('Эфир');
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([
  ['superadmin', '/admin', '/admin', 'Админка'],
  ['superadmin', '/admin/requests', '/admin', 'Админка'],
  ['superadmin', '/admin/ads', '/admin', 'Админка'],
  ['ad_manager', '/admin/ads', '/admin/ads', 'Реклама'],
])('на телефоне в кабинете %s на %s есть выход и вкладки для перехода между доменами',
  async (role, path, home, label) => {
    get.mockResolvedValue({ role });
    await render(path, true, true);
    expect(bottom().findAllByType('a').map(link => link.props.href)).toEqual([
      '/events', '/map', '/streams', '/profile', home,
    ]);
    expect(bottom().findByProps({ 'aria-current': 'page' }).children).toContain(label);
    expect(tree.root.findAllByType('button').some(button => button.children.includes('Выйти'))).toBe(true);
    expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
    expect(get).toHaveBeenCalledTimes(1);
  },
);

it('сохраняет активную вкладку Студия внутри турниров организации', async () => {
  get.mockResolvedValue({ role: 'org_admin' });
  await render('/dashboard/events', true, true);
  expect(bottom().findByProps({ 'aria-current': 'page' }).children).toContain('Студия');
  expect(bottom().findByProps({ href: '/streams' }).children).toContain('Эфир');
  expect(bottom().findAllByType('button')).toHaveLength(0);
});

it.each([true, false])('даёт исполнителю доступ в Студию и профиль (телефон %s)', async phone => {
  get.mockResolvedValue({ role: 'account', account: { hasDelegatedEvents: true } });
  await render('/dashboard/events/cup', true, phone);
  expect(tree.root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard/events');
  expect(tree.root.findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  if (!phone) {
    openMenu();
    expect(burger().findByProps({ href: '/dashboard/events' })).toBeDefined();
    expect(burger().findByProps({ href: '/profile' })).toBeDefined();
  }
});

it.each([
  ['org_admin', '/dashboard'],
  ['account', '/profile'],
  ['ad_manager', '/admin/ads'],
  ['superadmin', '/admin'],
])('на десктопе и планшете даёт %s ссылку на свой раздел и выделяет поиск', async (role, home) => {
  get.mockResolvedValue({ role });
  await render('/search', true, false);
  expect(tree.root.findByProps({ href: home })).toBeDefined();
  expect(tree.root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/search');
  openMenu();
  expect(burger().findByProps({ href: home })).toBeDefined();
  expect(burger().findByProps({ 'aria-current': 'page' }).props.href).toBe('/search');
});

it('в шапке каталога выводит спортсменов между картой и трансляциями и сохраняет организации в меню', async () => {
  await render('/athletes', true, false);
  const links = tree.root.findByProps({ 'aria-label': 'Основные разделы' });
  expect(links.findAllByType('a').map(link => link.props.href)).toEqual([
    '/', '/events', '/map', '/athletes', '/streams', '/archive', '/search',
  ]);
  expect(links.findByProps({ 'aria-current': 'page' }).props.href).toBe('/athletes');
  act(() => links.findByType('button').props.onClick());
  expect(links.findByProps({ href: '/organizations' })).toBeDefined();
});

it('показывает обычную навигацию в окружении без navigator', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Reflect.deleteProperty(globalThis, 'navigator');
  try {
    await render('/streams', true);
    openMenu();
    expect(burger().findByProps({ href: '/' }).children).toEqual(['Главная']);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
  }
});

it.each([
  ['iPhone', undefined, false],
  ['iPad Mobile', undefined, true],
  ['Android Mobile', false, true],
  ['Desktop', true, false],
] as const)('на статической странице выбирает навигацию по устройству (%s, %s)', async (userAgent, mobile, home) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { userAgent, userAgentData: { mobile } },
  });
  try {
    await render('/streams', true);
    if (home) {
      openMenu();
      expect(burger().findByProps({ href: '/' }).children).toEqual(['Главная']);
      expect(burger().findByProps({ 'aria-current': 'page' }).props.href).toBe('/streams');
    } else {
      expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
      expect(bottom().findByProps({ href: '/' }).children).toContain('Лента');
      expect(bottom().findByProps({ href: '/profile' }).children).toContain('Профиль');
      expect(bottom().findByProps({ 'aria-current': 'page' }).props.href).toBe('/streams');
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

it('в Safari потеря фокуса без relatedTarget сохраняет пункт «Ещё» до клика', async () => {
  await render('/', true, false);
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
  await render(path, true, false);
  const links = tree.root.findByProps({ 'aria-label': 'Основные разделы' });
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
    await render(path, true, false);
    const links = tree.root.findByProps({ 'aria-label': 'Основные разделы' });
    expect(tree.root.findByProps({ 'aria-current': 'page' }).props.href).toBe('/dashboard');
    expect(tree.root.findByProps({ href: '/watch/club' })).toBeDefined();
    expect(links.findByProps({ href: '/athletes' })).toBeDefined();
    act(() => links.findByType('button').props.onClick());
    expect(links.findByProps({ href: '/organizations' })).toBeDefined();
  },
);

it('оставляет на пульте личного аккаунта переход в профиль без доступа в Студию', async () => {
  get.mockResolvedValue({ role: 'account' });
  await render('/dashboard/events/cup/secretary', true, false);
  expect(tree.root.findByProps({ href: '/profile' })).toBeDefined();
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/dashboard/events' })).toHaveLength(0);
});

it.each(['/admin', '/admin/ads'])('оставляет отдельную шапку кабинета на %s', async path => {
  await render(path, true, false);
  expect(tree.root.findByType('header').props['data-catalog-header']).toBeUndefined();
  expect(tree.root.findByProps({ href: '/organizations' })).toBeDefined();
});
