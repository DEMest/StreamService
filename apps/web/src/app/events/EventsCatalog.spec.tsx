import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, type ApiSchemas } from '@/lib/api';
import { catalogParams, mapLink } from '@/lib/catalog';
import { quickFilter } from '@/components/catalog/CatalogFilters';
import { TimingOverlay } from '@/components/TimingOverlay';
import { VenueVideo } from '@/components/VenueVideo';
import { TournamentMultiview } from '@/components/TournamentMultiview';
import type { Timeline } from '@/lib/timing';
import { mapResults, markerTitle, pinType, mapPointLabel, focusZoom } from '../map/world-marker';
import { EventsCatalog, Headliner } from './EventsCatalog';
import { TournamentPage } from './[eventId]/TournamentPage';

const mockParams = new URLSearchParams();
const mockTimelines = new Map<string, Timeline>();
let mockDesktop = true;
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ usePathname: () => '/events', useSearchParams: () => mockParams }));
jest.mock('@/components/catalog/useCatalog', () => ({
  ...jest.requireActual('@/components/catalog/useCatalog'), useCatalogDesktop: () => mockDesktop,
}));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: (_, key) => key === '__esModule' ? true : 'svg' }));
jest.mock('@/components/TournamentSubscription', () => ({ TournamentSubscription: () => <button>Подписаться</button> }));
jest.mock('@/components/VenueVideo', () => ({ VenueVideo: () => <video /> }));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: new Map(), timelines: mockTimelines, snapshot: {} }),
}));

const card = {
  id: 'cup', title: 'Кубок Сибири', level: 'regional', city: 'Омск', sport: 'Борьба', regionCode: null,
  startsOn: '2026-03-01', endsOn: '2026-03-02', timeZone: null, status: 'live', isLive: true, subscribed: false,
  address: null, birthYearFrom: null, birthYearTo: null, venues: [], posterUrl: '/poster',
  catalog: {
    source: 'local', marker: 'broadcasting', calendarNow: false, disciplines: ['Вольная борьба'], ageGroups: [],
    venueCount: 2, liveCount: 1, firstLiveVenue: 2, recordingCount: 0, boutCount: 1, finishedCount: 0,
    thumbnailUrl: '/preview', thumbnailQuad: 4,
  },
} satisfies ApiSchemas['EventFeedCardDto'];
const get = jest.spyOn(api, 'get');
let tree: ReactTestRenderer;
let client: QueryClient;
const text = () => JSON.stringify(tree.toJSON());
const hrefs = () => tree.root.findAllByType('a').map(link => link.props.href);
const button = (label: string) => tree.root.findAllByType('button').find(b => b.children.includes(label))!;

beforeEach(() => {
  jest.useFakeTimers();
  mockDesktop = true;
  mockTimelines.clear();
  Object.assign(globalThis, { window: { history: { replaceState: jest.fn() } } });
  mockParams.delete('all');
  mockParams.delete('tab');
  mockParams.delete('q');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  get.mockReset();
});
afterEach(() => {
  act(() => tree?.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function render(child: React.ReactElement) {
  await act(async () => { tree = create(<QueryClientProvider client={client}>{child}</QueryClientProvider>); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
}

it('ведёт с обложки и одной кнопки «Смотреть эфир» на все камеры и раскрывает каталог', async () => {
  const page = { items: Array.from({ length: 7 }, (_, i) => ({ ...card, id: 'c' + i })), nextCursor: null };
  await render(<EventsCatalog initial={page} fetchedAt={Date.now()} />);
  expect(get).not.toHaveBeenCalled();
  expect(hrefs().filter(href => href === '/events/c0/multiview')).toHaveLength(2);
  expect(hrefs().some(href => href?.includes('tab=broadcasts'))).toBe(false);
  expect(tree.root.findByProps({ className: 'catalog-action' }).props.href).toBe('/events/c0/multiview');
  expect(text()).not.toContain('Мультивью');
  expect(text()).not.toContain('Подписаться');
  expect(tree.root.findAllByProps({ className: 'catalog-poster' })).toHaveLength(3);
  act(() => button('Все турниры').props.onClick());
  expect(window.history.replaceState).toHaveBeenCalledWith(null, '', '/events?all=1');
  mockParams.set('all', '1');
  act(() => tree.update(<QueryClientProvider client={client}><EventsCatalog initial={page} fetchedAt={Date.now()} /></QueryClientProvider>));
  expect(tree.root.findAllByProps({ className: 'catalog-poster' })).toHaveLength(6);
  expect(hrefs().filter(href => href === '/events/c0')).toHaveLength(1);
});

it('предлагает продолжить поиск после пустой порции и показывает сбой в продолжении', async () => {
  mockParams.set('q', 'Кубок');
  const coverage = { enabled: ['local', 'uww'], unavailable: [] };
  get.mockResolvedValueOnce({ coverage, items: [], nextCursor: 'next' })
    .mockResolvedValueOnce({ coverage: { ...coverage, unavailable: ['uww'] }, items: [card], nextCursor: null });
  await render(<EventsCatalog fetchedAt={Date.now()} />);
  expect(text()).toContain('Продолжите поиск');
  expect(text()).not.toContain('Другие турниры');
  act(() => button('Показать ещё').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(text()).toContain(card.title);
  expect(text()).toContain('Часть международных данных временно недоступна');
});

it('при ошибке афиши использует четверть составного превью и выдерживает отказ обеих картинок', async () => {
  await render(<Headliner event={card} />);
  const img = () => tree.root.findByType('img');
  expect(img().props.style).toBeUndefined();
  act(() => img().props.onError());
  expect(img().props.src).toEqual('/preview');
  expect(img().props.style.transformOrigin).toBe('right bottom');
  act(() => img().props.onError());
  expect(img().props.src).toEqual(expect.stringMatching(/throw\.webp$/));
  act(() => img().props.onError());
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(text()).toContain('Смотреть эфир');
});

it.each([
  ['upcoming', 0, undefined, 'О турнире', '/events/cup'],
  ['live', 0, undefined, 'О турнире', '/events/cup'],
  ['finished', 1, undefined, 'Результаты', '/events/cup?tab=results'],
  ['finished', 1, 'bout', 'Смотреть запись', '/events/cup?boutId=bout'],
] as const)('показывает доступное действие для %s с числом результатов %i и записью %s', async (marker, finishedCount, firstRecordingBoutId, label, href) => {
  await render(<Headliner event={{ ...card, catalog: {
    ...card.catalog, marker, liveCount: 0, finishedCount, firstRecordingBoutId,
  } }} />);
  expect(text()).toContain(label);
  expect(text()).not.toContain('Смотреть эфир');
  expect(hrefs()).toContain(href);
  expect(hrefs()).not.toContain('/events/cup/multiview');
});

it('показывает ожидание ответа и сброс для пустой выдачи', async () => {
  let reply!: (value: unknown) => void;
  get.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  mockParams.set('q', 'нет');
  await render(<EventsCatalog fetchedAt={Date.now()} />);
  expect(text()).toContain('Загружаем турниры');
  await act(async () => { reply({ items: [], nextCursor: null }); await jest.advanceTimersByTimeAsync(5); });
  expect(text()).toContain('Совпадений нет');
  expect(button('Сбросить фильтры')).toBeDefined();
});

it('разрешает повторить запрос при ошибке, не печатает текст исключения', async () => {
  get.mockRejectedValueOnce(new Error('private upstream details')).mockResolvedValueOnce({ items: [], nextCursor: null })
    .mockResolvedValueOnce([]);
  await render(<EventsCatalog fetchedAt={Date.now()} />);
  expect(text()).not.toContain('private upstream details');
  act(() => button('Повторить').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(text()).toContain('Ждём новые турниры');
});

it('на узком экране открывает каталог, отдельные афиши и фильтры в диалоге', async () => {
  mockDesktop = false;
  get.mockResolvedValueOnce({ items: [card], nextCursor: null });
  await render(<EventsCatalog fetchedAt={Date.now()} />);
  expect(hrefs()).toContain('/events?feed=1');
  expect(hrefs()).toContain('/events/cup');
  act(() => button('Фильтры').props.onClick());
  expect(tree.root.findByType('dialog').props['aria-label']).toBe('Фильтры');
  act(() => button('Сбросить фильтры').props.onClick());
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});

it('не запрашивает состав, записи или протокол при открытии обзора', async () => {
  get.mockResolvedValueOnce({ ...card, partner: null });
  await render(<TournamentPage eventId="cup" />);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/public/events/cup?catalog=world', expect.anything());
  const sidebar = tree.root.findByType('aside').findByType('nav');
  expect(sidebar.props['aria-label']).toBe('Разделы турнира');
  expect(sidebar.findByProps({ 'aria-current': 'page' }).children).toContain('Обзор');
  const live = sidebar.findByType('a');
  expect(live.props).toMatchObject({ href: '/events/cup/multiview', replace: true });
  expect(text()).not.toMatch(/Только счёт|Мультивью|Табло|Подписаться/);
  expect(button('Участники')).toBeDefined();
  act(() => button('Участники').props.onClick());
  expect(window.history.replaceState).toHaveBeenCalledWith(null, '', '/events/cup?tab=participants');
  expect(button('Записи')).toBeUndefined();
  expect(button('Медальный зачёт')).toBeUndefined();
  expect(tree.root.findAllByType('video')).toHaveLength(0);
});

it.each(['overview', 'schedule', 'participants', 'matches', 'results', 'recordings'])(
  'из раздела %s возвращает к общему эфиру этого турнира без нового шага в истории', async tab => {
    mockParams.set('tab', tab);
    get.mockResolvedValueOnce({ ...card, id: 'my-cup', catalog: {
      ...card.catalog, boutCount: 2, finishedCount: 1, recordingCount: 1,
    } }).mockResolvedValue({ items: [], nextCursor: null, weightClasses: [] });
    await render(<TournamentPage eventId="my-cup" />);
    const back = tree.root.findByType('header').findByType('a');
    expect(back.children).toContain('К эфиру');
    expect(back.props).toMatchObject({ href: '/events/my-cup/multiview', replace: true });
  },
);

it('без публичного видео возвращает в каталог даже во время турнира', async () => {
  mockDesktop = false;
  get.mockResolvedValueOnce({ ...card, catalog: { ...card.catalog, liveCount: 0, marker: 'live' } });
  await render(<TournamentPage eventId="cup" />);
  const back = tree.root.findByType('header').findByType('a');
  expect(back.children).toContain('Турниры');
  expect(back.props).toMatchObject({ href: '/events', scroll: false });
  expect(hrefs()).not.toContain('/events/cup/multiview');
});

async function renderRecordings(recording: { hlsUrl: string; previewUrl: string } | null) {
  mockParams.set('tab', 'recordings');
  const venues = [{ id: 'm', number: 2, name: 'Ковёр Б' }];
  get.mockImplementation(async path => {
    if (path === '/v1/public/events/cup?catalog=world') {
      return { ...card, venues, catalog: { ...card.catalog, recordingCount: 1 } };
    }
    if (path.endsWith('/bout-filters')) return { weightClasses: ['74 кг'] };
    if (path.endsWith('/bouts?section=recordings')) return {
      items: [{
        id: 'first', status: 'finished', redScore: 4, blueScore: 2, venueNumber: 2, stage: 'Final 1-2', recording,
      }],
      nextCursor: null,
    };
    throw new Error(path);
  });
  await render(<TournamentPage eventId="cup" />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
}

it('в записях турнира показывает те же превью со ссылками на схватки без фильтра по ковру', async () => {
  await renderRecordings({ hlsUrl: '/first.m3u8', previewUrl: '/first.jpg' });
  expect(hrefs()).toContain('/events/cup?boutId=first&from=recordings');
  expect(tree.root.findAllByProps({ 'aria-label': 'Ковёр' })).toHaveLength(0);
  expect(text()).toContain('Финал · Ковёр Б');
  expect(tree.root.findByProps({ 'aria-label': 'Вес' })).toBeDefined();
});

it('при выборе и сбросе веса сохраняет выбранный ковёр', async () => {
  mockParams.set('tab', 'matches');
  get.mockImplementation(async path => {
    if (path.endsWith('?catalog=world')) return { ...card, venues: [{ id: 'm', number: 2, name: 'Ковёр Б' }] };
    if (path.endsWith('/bout-filters')) return { weightClasses: ['74 кг'] };
    return { items: [], nextCursor: null };
  });
  await render(<TournamentPage eventId="cup" />);
  const field = (label: string) => tree.root.findByProps({ 'aria-label': label });
  const choose = (label: string, value: string) => act(() => field(label).props.onChange({ target: { value } }));
  choose('Ковёр', '2');
  choose('Вес', '74 кг');
  const path = '/v1/public/events/cup/bouts?section=matches&venueNumber=2';
  const weight = new URLSearchParams({ weightClass: '74 кг' });
  expect(get).toHaveBeenLastCalledWith(`${path}&${weight}`, expect.anything());
  choose('Вес', '');
  expect(field('Ковёр').props.value).toBe('2');
  expect(field('Вес').props.value).toBe('');
  expect(get).toHaveBeenLastCalledWith(path, expect.anything());
});

it('показывает пустое состояние, если запись больше не доступна зрителю', async () => {
  await renderRecordings(null);
  expect(hrefs()).not.toContain('/events/cup?boutId=first&from=recordings');
  expect(text()).toContain('Здесь появятся записи завершённых схваток турнира.');
});

it('показывает разделы рядом с эфиром и сворачивает их без перезапуска видео и навигации', async () => {
  Object.assign(globalThis, { document: new EventTarget() });
  const venues = ['A', 'B'].map((id, i) => ({ id, name: `Ковёр ${id}`, number: i + 1, hlsUrl: `/${id}.m3u8` }));
  for (const { id } of venues) mockTimelines.set(id, { offsetMs: 0, history: [] });
  get.mockImplementation(async url => url.endsWith('?catalog=world')
    ? { ...card, venues, catalog: { ...card.catalog, liveCount: 2, recordingCount: 8, boutCount: 10, finishedCount: 8 } }
    : url.includes('/bouts?') ? { items: [], nextCursor: null } : { ...card, catalog: undefined, venues });
  await render(<TournamentMultiview eventId="cup" />);
  expect(get).toHaveBeenCalledWith('/v1/public/events/cup/bouts?section=recordings&limit=12', expect.anything());
  expect(get).toHaveBeenCalledTimes(3);
  expect(tree.root.findAllByType(VenueVideo)).toHaveLength(2);
  expect(text()).not.toMatch(/Только счёт|Табло|Подписаться/);
  const video = tree.root.findAllByType(VenueVideo)[0];
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  const nav = tree.root.findByType('aside').findByType('nav');
  expect(tree.root.findByType('header').findAllByType('a')).toHaveLength(0);
  expect(nav.findAllByType('a').map(link => link.props.href)).toEqual([
    '/events/cup', '/events/cup?tab=schedule', '/events/cup?tab=participants',
    '/events/cup?tab=matches', '/events/cup?tab=results', '/events/cup?tab=recordings',
  ]);
  expect(nav.findAllByType('a').every(link => link.props.replace)).toBe(true);
  expect(nav.findByProps({ 'aria-current': 'page' }).children).toContain('Трансляции');
  const toggle = tree.root.findByProps({ 'aria-label': 'Разделы турнира', 'aria-expanded': true });
  act(() => toggle.props.onClick());
  expect(toggle.props['aria-expanded']).toBe(false);
  const sidebar = tree.root.findByType('aside');
  expect(sidebar.props['aria-hidden']).toBe(true);
  expect(sidebar.findByType('nav')).toBe(nav);
  act(() => toggle.props.onClick());
  expect(toggle.props['aria-expanded']).toBe(true);
  expect(sidebar.props['aria-hidden']).toBeFalsy();
  expect(sidebar.findByType('nav')).toBe(nav);
  expect(tree.root.findAllByType(VenueVideo)[0]).toBe(video);
  for (const { id, number, hlsUrl } of venues) {
    act(() => button(`Камера ${number}`).props.onClick());
    const video = tree.root.findByType(VenueVideo);
    const overlay = tree.root.findByType(TimingOverlay);
    expect(video.props.src).toBe(hlsUrl);
    expect(overlay.props.timeline).toBe(mockTimelines.get(id));
    expect(overlay.props.player).toBe(video.props.playerRef);
  }
  expect(window.history.replaceState).not.toHaveBeenCalled();
});

it('для сетки читает только нужный вес, сохраняет нулевой счёт, победителя и фактическое покрытие', async () => {
  mockParams.set('tab', 'brackets');
  const categories = ['a', 'b'].map(id => ({ id: 'fs:' + id, label: id, bracket: true, matches: 3 }));
  get.mockResolvedValueOnce({ ...card, catalog: {
    ...card.catalog, source: 'uww', marker: 'finished', liveCount: 0, categories,
  } }).mockResolvedValueOnce({ matches: [{
    red: { firstName: 'Иван', lastName: 'Иванов', id: 'one' }, blue: { firstName: 'Антон', lastName: 'Петров' },
    round: 'Final 1-2', finished: true, winner: 'blue', redScore: 0, blueScore: 2, durationSeconds: 30,
  }] });
  await render(<TournamentPage eventId="cup" />);
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenLastCalledWith('/v1/public/events/cup/protocol?part=matches&category=fs%3Aa', expect.anything());
  expect(hrefs()).toContain('/athletes/one');
  expect(text()).toContain('Схваток в протоколе');
  expect(text()).toContain('Победа');
  expect(text()).toContain('0:30');
  expect(tree.root.findAllByType('b').some(b => b.children.includes('0'))).toBe(true);
});

it('удаляет лишние параметры, сохраняя страну, фильтр и подписки', () => {
  const params = catalogParams(new URLSearchParams('country=KZ&subscriptions=1&cursor=no&lat=18&period=past'), 'events');
  expect(quickFilter('events', params, 'broadcast').toString()).toBe('country=KZ&subscriptions=1&broadcast=1');
  expect(quickFilter('athletes', new URLSearchParams('q=name&source=uww'), 'recordings').toString()).toBe('q=name&recordings=1');
});

it('различает варианты одного турнира по дате, возрасту и дисциплине в списке на карте', () => {
  const point = {
    id: 'key', title: 'Кубок', marker: 'finished' as const, level: 'international', status: 'finished' as const,
    cityLevel: true, lat: 1, lng: 2, startsOn: '2021-03-01', ageGroups: ['U17'], disciplines: ['Вольная борьба'],
  };
  expect(mapPointLabel(point)).toContain('01.03.2021');
  expect(mapPointLabel(point)).toContain('Вольная борьба');
  expect(mapPointLabel(point)).toContain('U17');
  expect(markerTitle(point)).toContain('Кубок');
  expect(markerTitle(point)).not.toBe(markerTitle({ ...point, ageGroups: ['U20'] }));
});

it('переходит к обзору города или к площадке с координатами организатора', () => {
  const event = { ...card, catalog: { ...card.catalog, lat: 1, lng: 2 } };
  expect(mapLink(event)).toBe('/map?event=cup&lat=1&lng=2');
  expect(mapLink({ ...event, catalog: { ...event.catalog, cityLevel: true } })).toContain('place=city');
  expect(focusZoom(true)).toBe(12);
  expect(focusZoom()).toBe(18);
});

it('отличает кластер с эфиром от дат без подтверждения по подписям', () => {
  const cluster = { lat: 1, lng: 2, count: 8, live: 3, broadcasting: 1, marker: 'broadcasting' } as const;
  expect(markerTitle(cluster)).toContain('Идут сейчас — 3. В эфире — 1');
  const city = { ...cluster, firstEventId: 'live' };
  expect(markerTitle(city)).toContain('Открыть турниры в этой точке');
  const point = { lat: 5, lng: 8, marker: 'upcoming', title: 'Другой', status: 'waiting', level: 'local', id: 'later' } as const;
  const data = { points: [point], clusters: [city], truncated: false };
  expect(mapResults(data, true)).toEqual([city, point]);
  expect(mapResults(data)).toEqual([point, city]);
  expect(pinType({ ...cluster, live: 0, broadcasting: 0, marker: 'upcoming', calendarNow: 8 })).toBe('calendar');
});
