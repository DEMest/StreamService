import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Broadcasts } from '@/app/events/[eventId]/LocalTournament';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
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
  id: 'cup', venues: [{ id: 'a', number: 1, hlsUrl: '/live.m3u8', quad: 1 }, { id: 'b', number: 2 }],
} as ApiSchemas['EventDetailDto'];
const bout = {
  id: 'f1', status: 'finished', venueNumber: 2, sequence: 14, weightClass: '74 кг',
  redAthlete: { lastName: 'Иванов', firstName: 'Иван' }, blueLabel: 'Петров', redScore: 5, blueScore: 2,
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

it('во время эфира добавляет готовую запись турнира со счётом и открывает её под тем же видео', async () => {
  let ready = false;
  const request = jest.spyOn(api, 'get').mockImplementation(async path => {
    const url = new URL(path, 'https://example.test');
    if (url.pathname !== '/v1/public/events/cup/bouts' || url.searchParams.get('section') !== 'recordings') {
      throw new Error(path);
    }
    return { items: ready ? [bout] : [], nextCursor: null };
  });
  const root = await show(<Broadcasts event={event} initial={1} />);
  const live = root.findByType('video');
  act(() => live.props.onFirstFrame());
  const frames = setInterval(() => live.props.onTimeUpdate(Date.now()), 1_000);
  act(() => root.findByProps({ 'aria-label': 'Включить звук' }).props.onClick());
  expect(live.props.volume).toBe(1);
  expect(request).toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain('Здесь появятся записи');
  ready = true;
  await advance(15_100);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  expect(feed.findByType('img').props.src).toBe('/one.jpg');
  const card = feed.findByType('button');
  expect(card.props['aria-label']).toMatch(/Иванов.*5 : 2.*Петров/);
  expect(root.findAllByType('video')).toHaveLength(1);
  act(() => card.props.onClick());
  const videos = root.findAllByType('video');
  expect(videos[0]).toBe(live);
  expect(live.props.volume).toBe(0);
  expect(videos[1].props).toMatchObject({ isArchive: true, streamUrl: '/one.m3u8', viewMode: 'cam4' });
  await advance(15_100);
  expect(root.findAllByType('video')[1]).toBe(videos[1]);
  act(() => root.findByProps({ 'aria-label': 'Закрыть запись и вернуться в эфир' }).props.onClick());
  expect(root.findByType('video')).toBe(live);
  expect(live.props.volume).toBe(1);
  clearInterval(frames);
});

it('не прерывает запись при сдвиге страницы, но закрывает её после отзыва доступа', async () => {
  let shifted = false;
  let available = true;
  const next = { ...bout, id: 'f2', recording: { quad: null, hlsUrl: '/two.m3u8' } };
  jest.spyOn(api, 'get').mockImplementation(async path => {
    const url = new URL(path, 'https://example.test');
    if (url.pathname !== '/v1/public/events/cup/bouts') throw new Error(path);
    if (url.searchParams.get('boutId') === bout.id) return { items: available ? [bout] : [], nextCursor: null };
    return { items: [shifted ? next : bout], nextCursor: 'more' };
  });
  const root = await show(<Broadcasts event={event} initial={1} />);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  act(() => feed.findByProps({ 'aria-pressed': false }).props.onClick());
  const replay = feed.findByType('video');
  shifted = true;
  await advance(15_100);
  await advance();
  expect(feed.findByType('video')).toBe(replay);
  expect(replay.props.streamUrl).toBe('/one.m3u8');
  available = false;
  await advance(15_100);
  expect(feed.findAllByType('video')).toHaveLength(0);
});

it('после ошибки загружает продолжение и при выборе ковра начинает ленту этого турнира заново', async () => {
  let fail = true;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    const url = new URL(path, 'https://example.test');
    if (url.pathname !== '/v1/public/events/cup/bouts' || url.searchParams.get('section') !== 'recordings') {
      throw new Error(path);
    }
    if (fail) throw new ApiRequestError(503, undefined, 'Ошибка');
    if (url.searchParams.get('venueNumber') === '1' && !url.searchParams.has('cursor')) {
      return { items: [], nextCursor: null };
    }
    if (url.searchParams.get('cursor') === 'older') return { items: [{ ...bout, id: 'old' }], nextCursor: null };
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
  const cards = feed.findAllByProps({ 'aria-pressed': false });
  expect(cards).toHaveLength(2);
  act(() => cards[1].props.onClick());
  act(() => feed.findByType('select').props.onChange({ target: { value: '1' } }));
  await advance();
  expect(feed.findAllByType('video')).toHaveLength(0);
  expect(feed.findByProps({ role: 'status' }).children.join('')).toContain('На этом ковре пока нет записей');
});

it('в мультивью сохраняет выбранный ковёр, отключает его звук для записи и убирает ленту из мини-плеера', async () => {
  jest.spyOn(api, 'get').mockImplementation(async path =>
    path === '/v1/public/events/cup' ? event : { items: [bout], nextCursor: null });
  const root = await show(<TournamentMultiview eventId="cup" />);
  await advance();
  const live = root.findByType('video');
  act(() => root.findByProps({ 'aria-label': 'Включить звук · Ковёр 1' }).props.onClick());
  expect(live.props.volume).toBe(1);
  const feed = root.findByProps({ 'aria-label': 'Записи схваток' });
  act(() => feed.findByType('button').props.onClick());
  expect(root.findAllByType('video')[0]).toBe(live);
  expect(live.props.volume).toBe(0);
  expect(feed.findByType('video').props.streamUrl).toBe('/one.m3u8');
  act(() => feed.findByType('video').props.onEnded());
  expect(live.props.volume).toBe(1);
  act(() => tree.update(<QueryClientProvider client={client}>
    <TournamentMultiview eventId="cup" phone mini="posters" />
  </QueryClientProvider>));
  expect(root.findAllByProps({ 'aria-label': 'Записи схваток' })).toHaveLength(0);
});
