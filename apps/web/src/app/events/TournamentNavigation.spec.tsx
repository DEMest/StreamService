import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Header } from '@/components/Header';
import EventsLayout from './layout';

const mockHeaders = new Headers();
let mockPath: string;
jest.mock('next/headers', () => ({ headers: () => mockHeaders }));
jest.mock('next/navigation', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({}),
  useParams: () => ({ eventId: mockPath.split('/')[2] }),
}));
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({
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
  ['/profile', '/', 'Профиль'],
])('на телефоне на %s только нижняя навигация, активная вкладка соответствует экрану',
  async (path, feedHref, current) => {
    await render(path);
    expect(tree.root.findAllByType('header')).toHaveLength(0);
    expect(tree.root.findAllByProps({ 'aria-label': 'Открыть меню' })).toHaveLength(0);
    const tabs = bottom().findAllByType('a');
    expect(tabs.map(t => t.props.href)).toEqual([feedHref, '/profile']);
    expect(bottom().findByProps({ 'aria-current': 'page' }).children).toContain(current);
    if (path === '/' || path === '/events') {
      const preventDefault = jest.fn();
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
  ['superadmin', ['/events', '/profile', '/admin']],
  ['ad_manager', ['/events', '/profile', '/admin/ads']],
  ['org_admin', ['/events', '/profile', '/dashboard']],
  ['account', ['/events', '/profile']],
] as const)('показывает внизу только доступные разделы для %s', async (role, links) => {
  get.mockResolvedValue({ role });
  await render('/events');
  expect(bottom().findAllByType('a').map(link => link.props.href)).toEqual(links);
  expect(get).toHaveBeenCalledTimes(1);
});

it('берёт текущий эфир из запроса страницы, переход к мультивью не запрашивает список', async () => {
  client.setQueryData(['public-event', 'cup'], { isLive: true });
  await render('/events/cup');
  expect(bottom().findByProps({ href: '/events/cup/multiview' }).props.prefetch).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
});

it('открывает список из кэша ленты и загружает продолжение только по нажатию', async () => {
  const page = { items: [{ id: 'one', title: 'Кубок' }], nextCursor: 'next' };
  client.setQueryData(['public-event-feed', 'mode=live'], { pages: [page], pageParams: [null] });
  await render('/');
  act(() => bottom().findByType('button').props.onClick());
  const dialog = bottom().findByType('dialog');
  expect(dialog.findByType('a').props.href).toBe('/events/one/multiview');
  expect(get).toHaveBeenCalledTimes(1);
  get.mockResolvedValueOnce({ items: [{ id: 'two', title: 'Первенство' }], nextCursor: null });
  await act(async () => {
    dialog.findAllByType('button').find(button => button.children.includes('Ещё турниры'))!.props.onClick();
    await jest.advanceTimersByTimeAsync(5);
  });
  expect(get).toHaveBeenLastCalledWith('/v1/public/events?mode=live&cursor=next');
  expect(dialog.findAllByType('a')).toHaveLength(2);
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
      '/events', '/events#live', '/profile', home,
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
  expect(bottom().findAllByType('button')).toHaveLength(1);
});

it('открывает список эфиров с домена панели на основном сайте и убирает метку перехода', async () => {
  const replaceState = jest.fn();
  Object.assign(globalThis, { window: {
    location: { hash: '#live', search: '' }, history: { state: null, replaceState },
  } });
  get.mockImplementation(async path => path === '/v1/auth/me' ? null : { items: [], nextCursor: null });
  try {
    await render('/events');
    expect(bottom().findByType('dialog')).toBeDefined();
    expect(get).toHaveBeenCalledWith('/v1/public/events?mode=live');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/events');
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});

it('в завершённом турнире предлагает выбрать эфир и объясняет пустой список', async () => {
  client.setQueryData(['public-event', 'cup'], { isLive: false });
  await render('/events/cup');
  get.mockResolvedValueOnce({ items: [], nextCursor: null });
  await act(async () => { bottom().findByType('button').props.onClick(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(bottom().findByProps({ role: 'status' }).children).toContain('Сейчас эфиров нет');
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
      expect(bottom().findAllByProps({ 'aria-current': 'page' })).toHaveLength(0);
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

it('при ошибке списка эфиров даёт повторить запрос без перехода с афиши', async () => {
  await render('/events');
  get.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { bottom().findByType('button').props.onClick(); });
  const dialog = bottom().findByType('dialog');
  expect(dialog.findByProps({ role: 'status' }).children).toContain('Загружаем эфиры…');
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(dialog.findByProps({ role: 'alert' }).children).toContain('Не удалось загрузить эфиры');
  get.mockResolvedValueOnce({ items: [{ id: 'cup', title: 'Кубок' }], nextCursor: null });
  await act(async () => {
    dialog.findAllByType('button').find(button => button.children.includes('Повторить'))!.props.onClick();
    await jest.advanceTimersByTimeAsync(5);
  });
  expect(dialog.findByType('a').props.href).toBe('/events/cup/multiview');
});
