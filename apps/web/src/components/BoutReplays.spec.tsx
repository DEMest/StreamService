import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Broadcasts } from '@/app/events/[eventId]/LocalTournament';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { BoutReplays } from './BoutReplays';
import { TournamentMultiview } from './TournamentMultiview';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('./MatPlayer', () => 'video');
jest.mock('./Chat', () => ({ Chat: 'aside' }));
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: () => true }));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: new Map(), timelines: new Map(), snapshot: {} }),
}));

const event = {
  id: 'cup', venues: [
    { id: 'a', name: null, number: 1, hlsUrl: '/live.m3u8', quad: 1, thumbnailUrl: null, liveBout: null },
    { id: 'b', name: 'Ковёр Б', number: 2, hlsUrl: null, quad: null, thumbnailUrl: null, liveBout: null },
  ],
} as ApiSchemas['EventDetailDto'];
const bout = {
  id: 'f1', status: 'finished', venueNumber: 2, sequence: 14, weightClass: '74 кг', stage: '1/4 Final',
  redAthlete: { id: 'red', lastName: 'Иванов', firstName: 'Иван', photoUrl: '/red.jpg' },
  blueAthlete: { id: 'blue', lastName: 'Петров', firstName: 'Пётр', photoUrl: null }, redScore: 5, blueScore: 2,
  recording: { quad: 4, hlsUrl: '/one.m3u8', previewUrl: '/one.jpg' },
};

let client: QueryClient;
let tree: ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(globalThis, { document: new EventTarget(), window: globalThis });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
  environmentManager.setIsServer(() => true);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function advance(ms = 20) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}
async function show(page: React.ReactNode) {
  const content = <QueryClientProvider client={client}>{page}</QueryClientProvider>;
  act(() => { tree = create(content); });
  await advance();
  return tree.root;
}

it('добавляет запись в общую ленту турнира, ведёт на схватку и в профили с фото и без', async () => {
  let ready = false;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    const url = new URL(path, 'https://example.test');
    if (url.pathname !== '/v1/public/events/cup/bouts' || url.searchParams.get('section') !== 'recordings'
      || url.searchParams.has('venueNumber')) throw new Error(path);
    return { items: ready ? [bout] : [], nextCursor: null };
  });
  const root = await show(<Broadcasts event={event} initial={1} />);
  const live = root.findByType('video');
  act(() => live.props.onFirstFrame());
  const frames = setInterval(() => live.props.onTimeUpdate(Date.now()), 1_000);
  expect(JSON.stringify(tree.toJSON())).toContain('Здесь появятся записи');
  ready = true;
  await advance(15_100);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  expect(feed.findAllByType('select')).toHaveLength(0);
  const link = feed.findByProps({ href: '/events/cup?boutId=f1&from=broadcasts' });
  expect(link.props['aria-label']).toMatch(/Иван Иванов.*5 : 2.*Пётр Петров.*1\/4 финала · Ковёр Б/);
  expect(link.findByType('img').props.src).toBe('/one.jpg');
  const red = feed.findByProps({ href: '/events/cup/athletes/red' });
  const blue = feed.findByProps({ href: '/events/cup/athletes/blue' });
  expect(red.findByType('img').props.src).toBe('/red.jpg');
  expect(blue.findAllByType('img')).toHaveLength(0);
  expect(blue.findByProps({ 'aria-hidden': true }).children).toContain('ПП');
  clearInterval(frames);
  expect(root.findByType('video')).toBe(live);
});

it('переворачивает только выбранное превью и берёт победителя из протокола даже при меньшем счёте', async () => {
  const fall = {
    ...bout, winner: 'blue', victoryMethod: 'fall', blueAthlete: { ...bout.blueAthlete, school: 'Вымпел' },
    startedAt: '2026-12-23T12:00:00Z', endedAt: '2026-12-23T12:03:15Z',
  };
  const get = jest.spyOn(api, 'get').mockResolvedValue({ items: [fall, { ...bout, id: 'f2' }], nextCursor: null });
  const root = await show(<BoutReplays eventId="cup" from="multiview" />);
  const [first, second] = root.findAllByType('article');
  const flip = first.findByType('button');
  expect(flip.props['aria-label']).toMatch(/Перевернуть.*Иван Иванов.*Пётр Петров/);
  act(() => flip.props.onClick());
  expect(flip.props['aria-expanded']).toBe(true);
  expect(second.findByType('button').props['aria-expanded']).toBe(false);
  const info = first.findByProps({ id: flip.props['aria-controls'] });
  expect(info.props['aria-hidden']).toBe(false);
  expect(info.findByType('strong').children).toContain('Пётр Петров');
  expect(info.findByType('time').children).toEqual(['03:15']);
  expect(info.findByProps({ children: '74 кг' })).toBeDefined();
  expect(info.findByProps({ children: 'Туше · Вымпел' })).toBeDefined();
  expect(get).toHaveBeenCalledTimes(1);
  get.mockResolvedValue({ items: [{ ...bout, id: 'new' }, fall], nextCursor: null });
  await advance(15_100);
  const [added, previous] = root.findAllByType('article');
  expect(added.findByType('button').props['aria-expanded']).toBe(false);
  expect(previous.findByType('button').props['aria-expanded']).toBe(true);
  act(() => flip.props.onClick());
  expect(flip.props['aria-expanded']).toBe(false);
  expect(first.findByProps({ href: '/events/cup?boutId=f1&from=multiview' })).toBeDefined();
});

it('смахивает превью в обе стороны без перехода, оставляя тап, прокрутку и отмену жеста браузеру', async () => {
  jest.spyOn(api, 'get').mockResolvedValue({ items: [bout], nextCursor: null });
  const root = await show(<BoutReplays eventId="cup" from="broadcasts" />);
  const flip = root.findByType('button');
  const link = root.findByProps({ href: '/events/cup?boutId=f1&from=broadcasts' });
  const start = { clientX: 120, clientY: 100 };
  const preventDefault = jest.fn();
  function swipe(x: number, y: number, interrupt?: 'cancel' | 'pinch') {
    act(() => {
      link.props.onTouchStart({ touches: [start] });
      if (interrupt === 'cancel') link.props.onTouchCancel();
      if (interrupt === 'pinch') link.props.onTouchStart({ touches: [start, start] });
      link.props.onTouchEnd({ touches: [], changedTouches: [{ clientX: x, clientY: y }], preventDefault });
    });
  }
  swipe(121, 102);
  swipe(50, 220);
  swipe(10, 100, 'cancel');
  swipe(10, 100, 'pinch');
  expect(preventDefault).not.toHaveBeenCalled();
  expect(flip.props['aria-expanded']).toBe(false);
  swipe(30, 94);
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(flip.props['aria-expanded']).toBe(true);
  const back = root.findByProps({ id: flip.props['aria-controls'] });
  expect(back.findByType('strong').children).toEqual(['5 : 2']);
  expect(back.findAllByType('time')).toHaveLength(0);
  swipe(220, 100);
  expect(flip.props['aria-expanded']).toBe(false);
  expect(preventDefault).toHaveBeenCalledTimes(2);
});

it('убирает отозванную запись и не придумывает профиль или стадию для быстрой схватки', async () => {
  let available = true;
  const quick = {
    ...bout, redAthlete: null, blueAthlete: null, redLabel: 'Краснов', blueLabel: 'Белов', stage: null,
    recording: { quad: null, hlsUrl: '/quick.m3u8', partial: true },
  };
  jest.spyOn(api, 'get').mockImplementation(async () => ({ items: available ? [quick] : [], nextCursor: null }));
  const root = await show(<Broadcasts event={event} />);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  const link = feed.findByType('a');
  expect(link.props['aria-label']).toMatch(/Запись до обрыва.*Краснов.*Белов.*Ковёр Б/);
  expect(JSON.stringify(tree.toJSON())).not.toMatch(/финала|№ 14|Сейчас смотрите/);
  available = false;
  await advance(15_100);
  expect(feed.findAllByType('a')).toHaveLength(0);
});

it('после ошибки загружает продолжение без деления записей по коврам', async () => {
  let fail = true;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    const url = new URL(path, 'https://example.test');
    if (fail) throw new ApiRequestError(503, undefined, 'Ошибка');
    if (url.searchParams.get('cursor') === 'older') {
      return { items: [{ ...bout, id: 'old', venueNumber: 1 }], nextCursor: null };
    }
    return { items: [bout], nextCursor: 'older' };
  });
  const root = await show(<Broadcasts event={event} initial={1} />);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  expect(feed.findByType('button').children).toContain('Повторить');
  fail = false;
  act(() => feed.findByType('button').props.onClick());
  await advance();
  act(() => feed.findByProps({ children: 'Показать ещё' }).props.onClick());
  await advance();
  const links = feed.findAllByType('a').filter(a => a.props.href.includes('?boutId='));
  expect(links.map(a => a.props.href)).toEqual([
    '/events/cup?boutId=f1&from=broadcasts', '/events/cup?boutId=old&from=broadcasts',
  ]);
  expect(links[1].props['aria-label']).toContain('Ковёр 1');
});

it('из мультивью открывает отдельную схватку, в мини-плеере ленту скрывает', async () => {
  jest.spyOn(api, 'get').mockImplementation(async path =>
    path === '/v1/public/events/cup' ? event : { items: [bout], nextCursor: null });
  const root = await show(<TournamentMultiview eventId="cup" />);
  await advance();
  expect(root.findByProps({ href: '/events/cup?boutId=f1&from=multiview' })).toBeDefined();
  act(() => tree.update(<QueryClientProvider client={client}>
    <TournamentMultiview eventId="cup" phone mini="posters" />
  </QueryClientProvider>));
  expect(root.findAllByProps({ 'aria-label': 'Записи схваток' })).toHaveLength(0);
});
