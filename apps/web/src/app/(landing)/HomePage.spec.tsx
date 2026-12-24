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
jest.mock('@/components/Header', () => ({ Header: () => <header /> }));
jest.mock('@/components/ContactForm', () => ({ ContactForm: () => <form /> }));
jest.mock('@/components/InteractiveDemo', () => ({ InteractiveDemo: () => <video /> }));
jest.mock('@/components/Footer', () => ({ Footer: () => <footer /> }));
jest.mock('framer-motion', () => ({ motion: { section: 'section', div: 'div' } }));
jest.mock('@phosphor-icons/react', () => ({
  Gauge: 'svg', Bell: 'svg', ArrowLeft: 'svg', MagnifyingGlass: 'svg', SlidersHorizontal: 'svg', CalendarBlank: 'svg', ArrowUpRight: 'svg',
  Broadcast: 'svg', Play: 'svg', ArrowRight: 'svg', MapTrifold: 'svg', Archive: 'svg',
  UsersThree: 'svg', VideoCamera: 'svg', X: 'svg',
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

  const root = await renderPage(() => EventsPage({ searchParams: { feed: '1' } }));
  expect(root.findAllByType('video')).toHaveLength(0);
  expect(root.findByProps({ 'aria-label': 'Управление лентой турниров' })).toBeDefined();
  expect(root.findByProps({ 'aria-label': 'Лента турниров' }).findByType('a').props.href).toBe('/events/cup?feed=1&from=posters');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringMatching(/events\?mode=live$/), expect.objectContaining({ cache: 'no-store', headers: undefined }),
  );
});

it('с афиши идущего турнира с коврами сразу открывает общий плеер', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ items: [{ ...cup, isLive: true, hasLiveVideo: true, venues: [
    { id: 'm', number: 1, name: 'Ковёр 1', liveBout: null },
  ] }], nextCursor: null }));
  const root = await renderPage(() => EventsPage({ searchParams: { feed: '1' } }));
  const poster = root.findByProps({ 'aria-label': 'Лента турниров' });
  expect(poster.findByType('a').props.href).toBe('/events/cup/multiview');
  expect(poster.findAllByType('span').some(el => el.children.includes('Смотреть эфир'))).toBe(true);
});

it.each([
  [false, {}, '/events/cup?feed=1&from=posters'],
  [true, { lastName: 'Titov' }, '/events/cup?feed=1&from=posters&q=Titov'],
])('оставляет переход к схваткам без видео или при фильтре по участнику (%j, %j)', async (hasLiveVideo, filters, href) => {
  const saved = JSON.stringify({ mode: 'live', q: '', filters });
  jest.useFakeTimers();
  Object.assign(globalThis, { sessionStorage: {
    getItem: (key: string) => key === 'tournament-feed:settings' ? saved : null,
    setItem: jest.fn(), removeItem: jest.fn(),
  } });
  try {
    const event = { ...cup, isLive: true, hasLiveVideo, venues: [{ id: 'm', number: 1 }] };
    fetchMock.mockImplementation(async () => Response.json({ items: [event], nextCursor: null }));
    const root = await renderPage(() => EventsPage({ searchParams: { feed: '1' } }));
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(root.findByProps({ 'aria-label': 'Лента турниров' }).findByType('a').props.href).toBe(href);
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
    jest.useRealTimers();
  }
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
    const root = await renderPage(renderTournamentFeed);
    expect(root.findAllByType('span').some(node => node.children.includes(expected))).toBe(true);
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
    await renderPage(renderTournamentFeed, scroller);
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    scroller.clientHeight = 600;
    resize();
    expect(scroller.scrollTop).toBe(600);
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
    jest.useRealTimers();
  }
});

it('загружает с сессией первую страницу афиши сразу со всеми статусами', async () => {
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
    await renderPage(renderTournamentFeed, scroller);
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


const ready = {
  id: 'one', title: 'Кубок Урала', startedAt: '2026-03-04T10:00:00Z', endedAt: '2026-03-04T12:00:00Z',
  orgSlug: 'club', orgName: 'Клуб «Сокол»', streamSlug: 'mat', streamName: 'Ковёр', hasPreview: true,
  recording: { id: 'r1', status: 'ready', duration: 7200, fileSize: null },
};
const stream = { orgSlug: 'club', orgName: 'Клуб', streamName: 'Ковёр 1', streamSlug: 'one', thumbnailUrl: '/mat.jpg' };
function feed(events: unknown[], streams: unknown[] = [], archive: unknown[] = []) {
  fetchMock.mockImplementation(async url => Response.json(String(url).endsWith('/broadcasts') ? archive : {
    items: String(url).includes('streams/live') ? streams : events, nextCursor: null,
  }));
}

it.each(['iPhone', 'Desktop'])('на главной для %s показывает турнир, прямую ссылку на эфир и форму заявки', async agent => {
  mockHeaders.set('user-agent', agent);
  mockCookies.set('access_token', { value: 'desktop-session' });
  mockCookies.set('refresh_token', { value: 'private' });
  feed([cup], [stream], [ready]);
  const root = await renderPage();
  expect(root.findByType('video')).toBeDefined();
  expect(root.findByProps({ id: 'contact' }).findByType('form')).toBeDefined();
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(expect.arrayContaining([
    '/events', '/events/cup', '/watch/club/one', '/streams', '/archive', '/map', '/athletes',
    '/watch/club/mat/archive?broadcast=one',
  ]));
  expect(root.findAllByProps({ 'aria-label': 'Лента турниров' })).toHaveLength(0);
  expect(root.findByProps({ className: 'pill main-cta enter' }).props.href).toBe('/watch/club/one');
  expect(root.findByProps({ 'aria-hidden': false }).findByType('img').props.src).toBe(stream.thumbnailUrl);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/events\?catalog=world&source=local&limit=16$/), expect.anything());
  for (const [url, init] of fetchMock.mock.calls) {
    const headers = String(url).endsWith('/broadcasts') ? undefined : { Cookie: 'access_token=desktop-session' };
    expect(init).toMatchObject({ cache: 'no-store', headers });
  }
});

it('показывает каждый турнир один раз и открывает его мультивью, даже если первым пришёл канал другого турнира', async () => {
  const other = { ...cup, id: 'grid', title: 'Кубок Сибири' };
  const catalog = { disciplines: ['Борьба'], marker: 'broadcasting', liveCount: 4, venueCount: 4 };
  feed([cup, other].map(event => ({ ...event, catalog, isLive: true })), [
    { ...stream, streamSlug: 'quad', tournaments: [other] },
    { ...stream, tournaments: [cup] },
    { ...stream, streamSlug: 'two', tournaments: [cup] },
  ]);
  const root = await renderPage();
  expect(root.findByProps({ className: 'pill main-cta enter' }).props.href).toBe('/events/cup/multiview');
  const tickets = root.findByProps({ className: 'rail ticket-row' }).findAllByType('a');
  expect(tickets.map(a => a.props.href)).toEqual(['/events/cup/multiview', '/events/grid/multiview']);
  const poster = root.findByProps({ 'aria-hidden': false });
  expect(poster.props['data-play']).toBe(true);
  act(() => poster.props.onClick());
  expect(root.findByType('dialog').findByType('a').props.href).toBe('/events/cup/multiview');
});

it('показывает турнир за пределами страницы каталога рядом с независимым эфиром', async () => {
  feed([], [stream, { ...stream, streamSlug: 'two', tournaments: [cup] }]);
  const root = await renderPage();
  const tickets = root.findByProps({ className: 'rail ticket-row' }).findAllByType('a');
  expect(tickets.map(a => a.props.href)).toEqual(['/events/cup/multiview', '/watch/club/one']);
  expect(tickets[0].props['aria-label']).toBe('Кубок, Клуб');
});

it('ставит ближайший турнир перед записями', async () => {
  feed([cup], [], [ready]);
  const root = await renderPage();
  expect(root.findByProps({ className: 'pill main-cta enter' }).props.href).toBe('/events/cup');
  expect(root.findByProps({ 'aria-hidden': false }).props['data-play']).toBeUndefined();
});

it('при пустом расписании даёт прямую ссылку на завершённый турнир', async () => {
  feed([{ ...cup, status: 'finished' }]);
  const root = await renderPage();
  expect(root.findByProps({ className: 'pill main-cta enter' }).props.href).toBe('/events/cup');
  expect(root.findByProps({ className: 'row cover-city enter' }).findByProps({ children: 'Завершён' })).toBeDefined();
});

it('выводит только готовые записи и оставляет кнопку просмотра со ссылкой на старый канал без slug', async () => {
  feed([], [], [{ ...ready, id: 'not-yet', recording: { status: 'processing' } }, { ...ready, streamSlug: '' }]);
  const root = await renderPage();
  expect(root.findByProps({ className: 'pill main-cta enter' }).props.href).toBe('/watch/club/archive?broadcast=one');
  expect(root.findAllByProps({ 'data-play': true })).toHaveLength(1);
  expect(root.findAllByType('a').some(a => a.props.href?.includes('not-yet'))).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('показывает путь в архив и на карту, когда турниров и эфиров нет', async () => {
  feed([]);
  const root = await renderPage();
  expect(root.findByProps({ children: 'Сейчас эфиров нет' })).toBeDefined();
  expect(root.findByProps({ children: 'Пока нет турниров' })).toBeDefined();
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(expect.arrayContaining(['/archive', '/map']));
});

it.each(['?1', '?0'])('в афишах для sec-ch-ua-mobile=%s загружает ближайшие турниры с текущей сессией, если нет эфиров', async mobile => {
  mockHeaders.set('sec-ch-ua-mobile', mobile);
  mockCookies.set('access_token', { value: 'test-session' });
  fetchMock.mockResolvedValueOnce(Response.json({ items: [], nextCursor: null }));
  const root = await renderPage(renderTournamentFeed);
  expect(root.findByProps({ 'aria-label': 'Лента турниров' }).findByType('a').props.href).toBe('/events/cup?feed=1&from=posters');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenLastCalledWith(expect.stringMatching(/events\?mode=upcoming$/), expect.objectContaining({
    cache: 'no-store', headers: { Cookie: 'access_token=test-session' },
  }));
});
