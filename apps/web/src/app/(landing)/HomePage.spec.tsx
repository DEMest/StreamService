import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Providers } from '../providers';
import EventsPage from '../events/page';
import { renderTournamentFeed } from '../events/renderTournamentFeed';
import HomePage from './page';

const mockHeaders = new Headers();
const mockCookies = new Map<string, { value: string }>();

jest.mock('next/headers', () => ({
  headers: () => mockHeaders,
  cookies: () => mockCookies,
}));
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/link', () => 'a');
jest.mock('@/components/catalog/useCatalog', () => ({
  ...jest.requireActual('@/components/catalog/useCatalog'),
  useCatalogDesktop: () => !/iPad|Tablet/.test(mockHeaders.get('user-agent') ?? ''),
}));
jest.mock('../events/TournamentNavigation', () => ({ TournamentNavigation: () => <nav /> }));
jest.mock('@/components/Header', () => ({ Header: () => <header /> }));
jest.mock('@/components/ContactForm', () => ({ ContactForm: () => <form /> }));
jest.mock('./Landing', () => ({ children }: { children: React.ReactNode }) => <>{children}<video /></>);
jest.mock('@phosphor-icons/react', () => ({
  MagnifyingGlass: 'svg', SlidersHorizontal: 'svg', CalendarBlank: 'svg', ArrowUpRight: 'svg',
  Broadcast: 'svg', Play: 'svg', ArrowRight: 'svg', MapTrifold: 'svg', Archive: 'svg',
  UsersThree: 'svg', VideoCamera: 'svg',
}));

const cup = { id: 'cup', title: 'Кубок', startsOn: '2026-12-14', endsOn: '2026-12-14' };
const fetchMock = jest.spyOn(globalThis, 'fetch');
let tree: ReactTestRenderer;

beforeEach(() => {
  mockHeaders.delete('sec-ch-ua-mobile');
  mockHeaders.delete('user-agent');
  mockCookies.clear();
  fetchMock.mockReset().mockImplementation(async () => Response.json({ items: [cup], nextCursor: null }));
});

afterEach(() => act(() => tree.unmount()));
afterAll(() => fetchMock.mockRestore());

async function renderPage(page = HomePage, scroller?: EventTarget) {
  const content = await page();
  await act(async () => {
    tree = create(<Providers>{content}</Providers>, {
      createNodeMock: ({ props }) => props.role === 'region' ? scroller : null,
    });
  });
  return tree.root;
}

it.each([
  ['Safari', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1'],
  ['Android', 'Mozilla/5.0 (Linux; Android 14) Chrome/129.0 Mobile Safari/537.36'],
  ['Client Hint', ''],
])('показывает гостю одну ленту с пультом и ссылкой на турнир (%s)', async (_, agent) => {
  if (agent) mockHeaders.set('user-agent', agent);
  else mockHeaders.set('sec-ch-ua-mobile', '?1');

  const root = await renderPage();
  expect(root.findAllByType('video')).toHaveLength(0);
  expect(root.findByProps({ id: 'contact' }).findByType('form')).toBeDefined();
  expect(root.findByProps({ 'aria-label': 'Управление лентой турниров' })).toBeDefined();
  expect(root.findByProps({ 'aria-label': 'Лента турниров' }).findByType('a').props.href).toBe('/events/cup');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringMatching(/events\?mode=live$/), expect.objectContaining({ cache: 'no-store', headers: undefined }),
  );
});

it.each([
  ['2026-12-14', '2026-12-14', '14 декабря 2026 г.'],
  ['2026-12-14', '2026-12-15', '14–15 декабря 2026 г.'],
  ['2026-11-30', '2026-12-01', '30 ноября – 1 декабря 2026 г.'],
  ['2026-12-31', '2027-01-02', '31 декабря 2026 г. – 2 января 2027 г.'],
])('показывает одинаковые даты афиши на сервере и в WebKit (%s, %s)', async (startsOn, endsOn, expected) => {
  mockHeaders.set('user-agent', 'iPhone');
  fetchMock.mockResolvedValueOnce(Response.json({ items: [{ ...cup, startsOn, endsOn }], nextCursor: null }));
  // В WebKit другое тире, а для разных лет «г.» выводится только в конце.
  const range = jest.spyOn(Intl.DateTimeFormat.prototype, 'formatRange')
    .mockReturnValue(expected.replace('–', '—').replace('2026 г. —', '2026 —'));
  try {
    const root = await renderPage();
    expect(root.findAllByType('p').some(node => node.children.includes(expected))).toBe(true);
  } finally {
    range.mockRestore();
  }
});

function mockResize() {
  let resize!: () => void;
  Object.assign(globalThis, {
    ResizeObserver: class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    },
  });
  return () => resize();
}

it('восстанавливает выбранную афишу после закрытия формы, скрывавшей ленту', async () => {
  mockHeaders.set('user-agent', 'iPhone');
  const second = { ...cup, id: 'second' };
  const resize = mockResize();
  const scroller = Object.assign(new EventTarget(), { clientHeight: 0, scrollTop: 0 });
  jest.useFakeTimers();
  Object.assign(globalThis, {
    sessionStorage: {
      getItem: (key: string) => key === 'tournament-feed:selected-event' ? second.id : null,
      setItem: jest.fn(), removeItem: jest.fn(),
    },
  });
  try {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [cup, second], nextCursor: null }))
      .mockResolvedValueOnce(Response.json({ ...second, status: 'live' }));
    await renderPage(HomePage, scroller);
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    scroller.clientHeight = 600;
    resize();
    expect(scroller.scrollTop).toBe(600);
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
    jest.useRealTimers();
  }
});

it('для десктопа загружает с сессией первую страницу Афиши сразу со всеми статусами', async () => {
  mockHeaders.set('sec-ch-ua-mobile', '?0');
  mockCookies.set('access_token', { value: 'test-session' });
  const page = await EventsPage({ searchParams: {} });
  expect(page.props.initial.items).toEqual([cup]);
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/events\?catalog=world&limit=16$/), expect.objectContaining({
    cache: 'no-store', headers: { Cookie: 'access_token=test-session' },
  }));
});

it('возвращает к выбранному турниру в сетке и удерживает его при смене числа колонок', async () => {
  const items = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map(id => ({ ...cup, id }));
  const resize = mockResize();
  const children = items.map((_, i) => ({ offsetTop: Math.floor(i / 3) * 420 }));
  const scroller = Object.assign(new EventTarget(), { clientWidth: 1300, clientHeight: 680, scrollTop: 0, children });
  jest.useFakeTimers();
  Object.assign(globalThis, {
    sessionStorage: {
      getItem: (key: string) => key === 'tournament-feed:selected-event' ? 'five' : null,
      setItem: jest.fn(), removeItem: jest.fn(),
    },
  });
  try {
    fetchMock.mockResolvedValueOnce(Response.json({ items, nextCursor: null }))
      .mockResolvedValueOnce(Response.json({ ...items[4], status: 'live' }));
    await renderPage(renderTournamentFeed, scroller);
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(scroller.scrollTop).toBe(420);
    scroller.clientWidth = 1050;
    children.forEach((card, i) => { card.offsetTop = Math.floor(i / 2) * 430; });
    resize();
    expect(scroller.scrollTop).toBe(860);
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
    jest.useRealTimers();
  }
});

it('сохраняет вторую афишу, когда при повороте scroll приходит раньше ResizeObserver', async () => {
  mockHeaders.set('user-agent', 'iPhone');
  const items = ['one', 'two', 'three'].map(id => ({ ...cup, id }));
  fetchMock.mockResolvedValueOnce(Response.json({ items, nextCursor: null }));
  const scroller = Object.assign(new EventTarget(), { clientHeight: 600, scrollTop: 0 });
  const resize = mockResize();
  const setItem = jest.fn();
  Object.assign(globalThis, { sessionStorage: { getItem: () => null, setItem, removeItem: jest.fn() } });
  try {
    await renderPage(HomePage, scroller);
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event('scroll'));
    scroller.clientHeight = 200;
    scroller.scrollTop = 400;
    scroller.dispatchEvent(new Event('scroll'));
    resize();
    expect(scroller.scrollTop).toBe(200);
    expect(setItem).toHaveBeenLastCalledWith('tournament-feed:selected-event', 'two');
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

it.each([
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
  'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 12; Tablet) Chrome/129.0 Safari/537.36',
  '',
])('на главной для %s показывает турнир и прямую ссылку на эфир вместе с демо', async (agent) => {
  mockHeaders.set('user-agent', agent);
  mockCookies.set('access_token', { value: 'desktop-session' });
  mockCookies.set('refresh_token', { value: 'private' });
  const mat = { orgSlug: 'club', orgName: 'Клуб', streamName: 'Ковёр 1', streamSlug: 'one' };
  fetchMock.mockImplementation(async url => Response.json({
    items: String(url).includes('streams/live') ? [mat] : [cup], nextCursor: null,
  }));
  const root = await renderPage();
  expect(root.findByType('video')).toBeDefined();
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(expect.arrayContaining([
    '/events', '/events/cup', '/watch/club/one', '/streams', '/archive', '/map',
  ]));
  expect(root.findAllByProps({ 'aria-label': 'Лента турниров' })).toHaveLength(0);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/events\?mode=live&limit=3$/), expect.anything());
  for (const [, init] of fetchMock.mock.calls) {
    expect(init).toMatchObject({ cache: 'no-store', headers: { Cookie: 'access_token=desktop-session' } });
  }
});

it('показывает ближайшие турниры, если сейчас нет идущих', async () => {
  fetchMock.mockImplementation(async url => Response.json({
    items: String(url).includes('mode=upcoming') ? [cup] : [], nextCursor: null,
  }));
  const root = await renderPage();
  expect(root.findByProps({ href: '/events/cup' })).toBeDefined();
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('при пустом расписании даёт прямую ссылку на завершённый турнир', async () => {
  fetchMock.mockImplementation(async url => Response.json({
    items: String(url).includes('mode=archive') ? [{ ...cup, status: 'finished' }] : [], nextCursor: null,
  }));
  const root = await renderPage();
  expect(root.findByProps({ href: '/events/cup' })).toBeDefined();
  expect(root.findByProps({ children: 'Завершён' })).toBeDefined();
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('показывает путь в архив и на карту, когда турниров и эфиров нет', async () => {
  fetchMock.mockImplementation(async () => Response.json({ items: [], nextCursor: null }));
  const root = await renderPage();
  expect(root.findByProps({ children: 'Сейчас эфиров нет' })).toBeDefined();
  expect(root.findByProps({ children: 'Пока нет турниров' })).toBeDefined();
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(expect.arrayContaining(['/archive', '/map']));
});

it.each([
  ['/', HomePage, '?1'],
  ['/events', renderTournamentFeed, '?0'],
] as const)('на %s загружает ближайшие турниры с текущей сессией, если нет эфиров', async (_, page, mobile) => {
  mockHeaders.set('sec-ch-ua-mobile', mobile);
  mockCookies.set('access_token', { value: 'test-session' });
  fetchMock.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  const root = await renderPage(page);
  expect(root.findByProps({ 'aria-label': 'Лента турниров' }).findByType('a').props.href).toBe('/events/cup');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenLastCalledWith(expect.stringMatching(/events\?mode=upcoming$/), expect.objectContaining({
    cache: 'no-store', headers: { Cookie: 'access_token=test-session' },
  }));
});

it('на десктопе сразу открывает эфир с первой обложки и даёт прямой путь к спортсменам', async () => {
  const mat = { orgSlug: 'club', orgName: 'Клуб', streamName: 'Финал', streamSlug: 'mat', thumbnailUrl: '/mat.jpg' };
  fetchMock.mockImplementation(async url => Response.json({
    items: String(url).includes('streams/live') ? [mat] : [cup], nextCursor: null,
  }));
  const root = await renderPage();
  const cover = root.findByProps({ href: '/watch/club/mat' });
  expect(cover.findByType('img').props.src).toBe(mat.thumbnailUrl);
  expect(root.findByProps({ href: '/athletes' })).toBeDefined();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
