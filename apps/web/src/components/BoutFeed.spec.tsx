import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { MiniPlayerContext } from '@/hooks/useFeedMode';
import { BoutFeed } from './BoutFeed';
import type { Timeline, Timing } from '@/lib/timing';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));
jest.mock('./BoutFeedControls', () => ({ BoutFeedControls: () => null }));
jest.mock('./Chat', () => ({ Chat: () => <input aria-label="Сообщение" /> }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('hls.js', () => ({ isSupported: () => false }));
jest.mock('@/hooks/usePublicScoreboard', () => ({
  usePublicScoreboard: () => ({ bouts: mockUpdates, timelines: mockTimelines }),
}));

type Bout = ApiSchemas['BoutCardDto'];
const mockUpdates = new Map<string, Bout>();
const mockTimelines = new Map<string, Timeline>();
let mockPath: string;
const athlete = { id: 'red', firstName: 'Игорь', lastName: 'Иванов', school: 'Север', photoUrl: null, birthYear: null };
const live: Bout = {
  id: 'one', status: 'live', revision: 1, startedAt: '2026-12-14T04:00:00Z', endedAt: null,
  hlsUrl: '/api/v1/public/orgs/demo/streams/mat/live/hls/master.m3u8', quad: 1, thumbnailUrl: '/live.jpg',
  venueId: 'mat', venueNumber: 1, redScore: 0, blueScore: 0, redAthlete: null, blueAthlete: null,
  scheduledAt: null, sequence: null, weightClass: null, liked: false, likeCount: 0, recentActions: [], recording: null,
};
const finished: Bout = {
  ...live, status: 'finished', revision: 2, endedAt: '2026-12-14T04:02:00Z', redScore: 7, blueScore: 2,
};
const clip = { hlsUrl: '/one/vod.m3u8', quad: 4 };
const timingUrl = `/v1/public/events/cup/bouts/one/recording/${Date.parse(finished.endedAt!)}/timing`;
const loadTiming = jest.fn();
const loadComments = jest.fn();
const discussion = { focus: jest.fn(), scrollIntoView: jest.fn() };
const url = '/v1/public/events/cup';
const lookup = url + '/bouts?boutId=one&limit=1';

class Video extends EventTarget {
  src = '';
  currentTime = 0;
  duration = 120;
  seekable = { length: 0 };
  muted = false;
  readyState = 2;
  videoWidth = 1280;
  videoHeight = 720;
  play = jest.fn(async () => {});
  pause = jest.fn();
  canPlayType = () => 'probably';
  removeAttribute = jest.fn();
  load = jest.fn();
}

let tree: ReactTestRenderer;
let client: QueryClient;
let swipe: (id: string, ratio?: number) => void;
let videos: Video[];
let orientation: EventTarget & { type: string };
let canvasHeight: number;
let resizeFeed: () => void;
const viewport = Object.assign(new EventTarget(), {
  clientHeight: 600, scrollTop: 0, querySelectorAll: () => [],
  querySelector: (): { offsetTop: number } | null => null,
});
const drawImage = jest.fn();
const loadCard = jest.fn();
const loadNext = jest.fn();
const loadMoments = jest.fn();
const partner = { text: 'Школа борьбы', link: 'https://club.example/', logoUrl: '/api/v1/public/events/cup/partner/logo' };
const closeMini = jest.fn();
const page = (incomingQuery = '') => (
  <QueryClientProvider client={client}>
    <MiniPlayerContext.Provider value={closeMini}>
      <BoutFeed eventId="cup" incomingQuery={incomingQuery} />
    </MiniPlayerContext.Provider>
  </QueryClientProvider>
);

async function advance(ms = 20) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

function mount(...items: Bout[]) {
  return mountPage(items, null);
}

async function mountPage(
  items: Bout[], nextCursor: string | null, eventPartner?: ApiSchemas['EventPartnerDto'], query = '',
) {
  jest.spyOn(api, 'get').mockImplementation(async (path, options) => {
    if (path === url) return { id: 'cup', partner: eventPartner, venues: [{ ...live, liveBout: live, id: 'mat' }] };
    if (path === url + (query ? '/bouts?boutId=one' : '/bouts')) return { items, nextCursor };
    if (path === url + '/bouts?cursor=next') return loadNext();
    if (path === url + '/bouts/one/highlights') return loadMoments();
    if (path.startsWith(url + '/bouts/one/comments')) return loadComments(path);
    if (path === timingUrl) return loadTiming();
    if (path === lookup) return loadCard(options?.signal);
    throw new Error(path);
  });
  act(() => {
    tree = create(page(query), {
      createNodeMock({ type, props }) {
        if (type === 'video') {
          const video = new Video();
          videos.push(video);
          return video;
        }
        if (type === 'canvas') return {
          width: 640, get height() { return canvasHeight; }, getContext: () => ({ drawImage, fillRect: jest.fn() }),
        };
        if (type === 'section' && props['aria-label'] === 'Комментарии к схватке') return discussion;
        if (props.role === 'region') return viewport;
        return null;
      },
    });
  });
  await advance();
  await advance();
}

function update(bout: Bout & Partial<ApiSchemas['PublicScoreboardBoutDto']>) {
  mockUpdates.set(bout.id, bout);
  act(() => tree.update(page()));
}

function hideTab(hidden: boolean) {
  act(() => {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

function rotate(type: string) {
  orientation.type = type;
  act(() => { orientation.dispatchEvent(new Event('change')); });
}

beforeEach(() => {
  loadTiming.mockReset();
  loadComments.mockReset();
  discussion.focus.mockClear();
  discussion.scrollIntoView.mockClear();
  mockPath = '/events/cup';
  jest.useFakeTimers({ now: Date.parse(finished.endedAt!) });
  environmentManager.setIsServer(() => false);
  orientation = Object.assign(new EventTarget(), { type: 'portrait-primary' });
  canvasHeight = 360;
  viewport.clientHeight = 600;
  viewport.scrollTop = 0;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { userAgent: 'iPhone' },
  });
  Object.assign(globalThis, {
    window: globalThis,
    history: { replaceState: jest.fn() },
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
    screen: { orientation },
    document: Object.assign(new EventTarget(), { hidden: false, querySelector: () => null }),
    IntersectionObserver: class {
      constructor(callback: (entries: {
        target: { offsetTop: number; dataset: { boutId: string } }; intersectionRatio: number;
      }[]) => void) {
        swipe = (boutId, intersectionRatio = 1) => act(() => callback([{
          target: { offsetTop: viewport.scrollTop, dataset: { boutId } }, intersectionRatio,
        }]));
      }
      disconnect() {}
    },
    ResizeObserver: class {
      constructor(private resize: () => void) {}
      observe(element: unknown) { if (element === viewport) resizeFeed = this.resize; }
      disconnect() {}
    },
    requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16),
    cancelAnimationFrame: clearTimeout,
  });
  client = new QueryClient();
  videos = [];
  closeMini.mockClear();
  drawImage.mockClear();
  loadCard.mockReset();
  loadNext.mockReset();
  loadMoments.mockReset();
  mockUpdates.clear();
  mockTimelines.clear();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  environmentManager.setIsServer(() => true);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const exitLabel = 'Закрыть полноэкранный режим';
const official = (): Timing => ({
  venueId: 'mat', venueNumber: 1, boutId: 'one', redScore: 0, blueScore: 0,
  redWarnings: 0, blueWarnings: 0, at: Date.now() - 3_000, overlay: true, delayMs: 2_000,
  redLastName: 'Иванов', blueLastName: 'Петров', period: 1,
  clock: { remainingMs: 90_000, mode: 'countdown', running: true },
});

it('в режиме экономии показывает четыре ковра, не создавая даже соседних плееров и фото', async () => {
  Object.assign(navigator, { connection: { saveData: true } });
  mockTimelines.set('mat', { history: [official()], offsetMs: 0 });
  const rows = [live, ...[2, 3, 4].map(venueNumber => ({
    ...live, id: `fight-${venueNumber}`, venueId: `mat-${venueNumber}`, venueNumber,
    redAthlete: { ...athlete, photoUrl: '/heavy.png' },
  }))];
  await mountPage(rows, 'next');
  const feed = () => tree.root.findByType('main');
  expect(feed().props.className).toContain('viewer-fights');
  expect(tree.root.findByProps({ children: 'Только счёт' }).props['aria-pressed']).toBe(true);
  const region = () => tree.root.findByProps({ 'aria-label': 'Счёт без видео' });
  expect(region().findAllByType('article')).toHaveLength(4);
  expect(region().findByType('time').children).toContain('01:27');
  update({ ...live, revision: 3, redScore: 2 });
  expect(region().findByProps({ children: '2 : 0' })).toBeDefined();
  await advance(30_000);
  expect(region().findByType('time').children).toContain('01:10');
  expect(region().findByProps({ children: 'Обновления задерживаются' })).toBeDefined();
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(videos).toHaveLength(0);
  expect(loadNext).not.toHaveBeenCalled();
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url)).toHaveLength(1);
  act(() => tree.root.findByProps({ children: 'Видео' }).props.onClick());
  await advance();
  expect(feed().props.className).toContain('viewer-fights');
  expect(videos[0].src).toBe(live.hlsUrl);
});

it('при сохранённом выборе не инициализирует загруженную из кэша запись, даже в альбомной ориентации', async () => {
  const storage = { getItem: (key: string) => key === 'bout-feed:mode' ? 'score' : null, setItem: jest.fn() };
  Object.assign(globalThis, { localStorage: storage });
  try {
    const item = { ...finished, recording: clip };
    client.setQueryData(['public-bouts', 'cup', ''], { pages: [{ items: [item] }], pageParams: [null] });
    await mount(item);
    rotate('landscape-primary');
    await advance();
    expect(videos).toHaveLength(0);
    act(() => tree.root.findByProps({ children: 'Смотреть запись' }).props.onClick());
    await advance();
    expect(videos[0].src).toBe(clip.hlsUrl);
    expect(storage.setItem).toHaveBeenCalledWith('bout-feed:mode', 'video');
    act(() => tree.root.findByProps({ children: 'Только счёт' }).props.onClick());
    expect(videos[0].load).toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalledWith('bout-feed:mode', 'score');
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it('задерживает баллы и итог вместе с кадрами, включая остановку видео, и не накладывает live на запись', async () => {
  const point = official();
  const timing = { history: [point], offsetMs: 0 };
  mockTimelines.set('mat', timing);
  await mount(live);
  expect(current().findByProps({ 'aria-label': 'Счёт на видео 0 : 0' })).toBeDefined();
  timing.history.push({ ...point, redScore: 2, at: Date.now() });
  update({ ...live, redScore: 2, revision: 2 });
  await advance(3_000);
  expect(current().findByProps({ 'aria-label': 'Счёт на видео 0 : 0' })).toBeDefined();
  expect(current().findAllByProps({ 'aria-label': 'Счёт 2 : 0' })).toHaveLength(0);
  videos[0].currentTime = 2.5;
  await advance(250);
  expect(current().findByProps({ 'aria-label': 'Счёт на видео 2 : 0' })).toBeDefined();
  timing.history.push({ ...point, at: Date.now(), winner: 'red', redScore: 7, blueScore: 2 });
  const result = { ...finished, endedAt: new Date().toISOString(), revision: 3, winner: 'red' as const };
  loadCard.mockResolvedValue({ items: [{ ...result, recording: clip }] });
  update(result);
  await advance(400);
  expect(current().findByProps({ 'aria-label': 'Счёт на видео 2 : 0' })).toBeDefined();
  await advance(2_000);
  videos[0].currentTime = 6;
  videos[0].dispatchEvent(new Event('timeupdate'));
  await advance(250);
  expect(current().findByProps({ 'aria-label': 'Счёт на видео 7 : 2' })).toBeDefined();
  await advance(2_500);
  videos[0].currentTime = 9;
  videos[0].dispatchEvent(new Event('timeupdate'));
  await advance(550);
  await advance(50);
  expect(current().findAllByProps({ 'aria-label': 'Счёт на видео 7 : 2' })).toHaveLength(0);
  expect(videos[0].load).toHaveBeenCalled();
  expect(videos.at(-1)?.src).toBe(clip.hlsUrl);
});

it('при долгих повторных остановках рекомендует текстовый режим', async () => {
  await mount(live);
  await advance(7_000);
  await advance(3_500);
  await advance(7_000);
  expect(tree.root.findByProps({ children: 'Видео зависает. Следить за счётом без видео' })).toBeDefined();
});

it('при отзыве доступа к потоку не удерживает видео завершающейся пары', async () => {
  mockTimelines.set('mat', { history: [official()], offsetMs: 0 });
  await mount(live);
  update({ ...finished, endedAt: new Date().toISOString(), revision: 3 });
  expect(current().findByType('video')).toBeDefined();
  act(() => { client.setQueryData(['public-event', 'cup'], { venues: [{ id: 'mat', hlsUrl: null }] }); });
  await advance();
  expect(videos[0].load).toHaveBeenCalled();
  expect(current().findAllByType('video')).toHaveLength(0);
});
const current = () => tree.root.findByProps({ 'aria-current': true });
function click(label: string) {
  act(() => current().findByProps({ type: 'button', 'aria-label': label }).props.onClick());
}

it('добавляет первую быструю схватку в пустую ленту и уточняет подписи без ссылок на профили', async () => {
  await mount();
  expect(tree.root.findAllByType('article')).toHaveLength(0);

  const quick = { ...live, id: 'quick', redLabel: '№17', blueLabel: null, hlsUrl: null };
  const start = { ...quick, redAthleteId: null, blueAthleteId: null, redLastName: '№17', blueLastName: null };
  jest.mocked(api.get).mockResolvedValueOnce({ items: [quick], nextCursor: null });
  update(start);
  await advance();
  expect(current().props['data-bout-id']).toBe('quick');
  expect(current().findByProps({ children: '№17' })).toBeDefined();
  expect(current().findByProps({ children: 'Синий' })).toBeDefined();
  expect(current().findAllByType('a')).toHaveLength(0);

  update({ ...start, revision: 2, redLastName: null, blueLastName: 'Орлов', leader: 'blue' });
  expect(current().findByProps({ children: 'Красный' })).toBeDefined();
  expect(current().findByProps({ children: 'Лидер · Орлов' })).toBeDefined();
  expect(current().findAllByProps({ children: '№17' })).toHaveLength(0);
  expect(current().findAllByType('a')).toHaveLength(0);
  click('О схватке');
  expect(current().findAllByType('h2').map(node => node.children.join(''))).toContain('Красный — Орлов');
  await advance();
  expect(loadCard).not.toHaveBeenCalled();
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url + '/bouts')).toHaveLength(2);
});

it('при старте и изменении счёта на другом ковре не перезагружает отфильтрованную ленту', async () => {
  const get = jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { venues: [] };
    if (path === url + '/bouts?venueNumber=1') return { items: [live], nextCursor: null };
    throw new Error(path);
  });
  const render = () => page('venueNumber=1');
  act(() => { tree = create(render()); });
  await advance();
  const other = { ...live, id: 'other', venueId: 'second', venueNumber: 2 };
  mockUpdates.set(other.id, other);
  act(() => tree.update(render()));
  await advance();
  mockUpdates.set(other.id, { ...other, revision: 2, redScore: 4 });
  act(() => tree.update(render()));
  await advance();
  const requests = get.mock.calls.map(([path]) => path).filter(path => path.includes('/bouts'));
  expect(requests).toEqual([url + '/bouts?venueNumber=1']);
  expect(tree.root.findAllByType('article').map(article => article.props['data-bout-id'])).toEqual(['one']);
});

it('показывает преимущество при равенстве на видео и итог по туше на табло с фактическим счётом', async () => {
  await mount({ ...live, redAthlete: athlete });
  update({ ...live, revision: 2, redScore: 3, blueScore: 3, redWarnings: 2, blueWarnings: 1, leader: 'red' });
  expect(current().findByProps({ children: 'Лидер · Иванов' })).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).toContain('Предупреждения');
  click('На весь экран');
  expect(current().findByProps({ 'aria-label': 'Счёт 3 : 3' })).toBeDefined();
  expect(current().findByProps({ children: 'Лидер · Иванов' })).toBeDefined();
  click(exitLabel);
  update({ ...finished, revision: 3, winner: 'blue', victoryMethod: 'fall', leader: 'red' });
  expect(current().findByProps({ children: 'Победитель · Синий угол' })).toBeDefined();
  expect(current().findByProps({ children: 'Туше' })).toBeDefined();
  expect(current().findAllByProps({ children: 'Лидер · Иванов' })).toHaveLength(0);
  const values = current().findAllByType('span').map(node => node.children.join(''));
  expect(values).toEqual(expect.arrayContaining(['7', '2']));
});

it('показывает неявку и победителя вместо 0:0, не ожидает клип и не запрашивает его', async () => {
  await mount({ ...live, status: 'waiting', startedAt: null, redAthlete: athlete, likeCount: 1 });
  update({
    ...finished, startedAt: null, redScore: 0, blueScore: 0, winner: 'red', victoryMethod: 'walkover',
    recentActions: [{ kind: 'finish', revision: 2, redScore: 0, blueScore: 0 }],
  });
  expect(current().findByProps({ children: 'Неявка' })).toBeDefined();
  expect(current().findByProps({ children: 'Победитель · Иванов' })).toBeDefined();
  expect(current().findAllByType('time')).toHaveLength(0);
  expect(current().findAllByProps({ 'aria-label': 'Последние действия' })).toHaveLength(0);
  expect(current().findAllByType('span').map(node => node.children.join(''))).not.toContain('0');
  click('О схватке');
  expect(current().findAllByProps({ children: 'Записи схватки пока нет.' })).toHaveLength(0);
  await advance(10_100);
  expect(loadCard).not.toHaveBeenCalled();
  expect(videos).toHaveLength(0);
});

it('при замене однофамильцем сразу убирает прежнее фото и обновляет только эту пару', async () => {
  const old = { ...athlete, photoUrl: '/old.jpg' };
  const replacement = { ...athlete, id: 'new', firstName: 'Никита', photoUrl: '/new.jpg' };
  const waiting: Bout = { ...live, status: 'waiting', startedAt: null, redAthlete: old };
  loadCard.mockResolvedValue({ items: [{ ...waiting, revision: 3, redAthlete: replacement }] });
  await mount(waiting, { ...waiting, id: 'two' });
  const score = { ...waiting, redAthleteId: old.id, redLastName: old.lastName, revision: 2 };
  update(score);
  await advance();
  expect(loadCard).not.toHaveBeenCalled();
  update({ ...score, revision: 3, redAthleteId: replacement.id });
  expect(current().findAllByProps({ src: '/old.jpg' })).toHaveLength(0);
  expect(current().findByType('a').props.href).toBe('/events/cup/athletes/new');
  await advance();
  expect(current().findAllByProps({ src: '/new.jpg' })).not.toHaveLength(0);
  expect(tree.root.findByProps({ href: '/events/cup/athletes/red' })).toBeDefined();
  update({ ...score, revision: 4, redAthleteId: replacement.id, status: 'live', startedAt: live.startedAt });
  await advance();
  expect(current().findByProps({ 'aria-label': 'Схватки спортсмена Никита Иванов' })).toBeDefined();
  expect(loadCard).toHaveBeenCalledTimes(1);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url + '/bouts')).toHaveLength(1);
});

it('загружает фотографии на табло только для текущей и следующей карточки, сохраняя ссылки', async () => {
  const person = (id: string) => ({ ...athlete, id, photoUrl: '/' + id + '.jpg' });
  const cards = ['one', 'two', 'three', 'four'].map(id => ({
    ...finished, id, redAthlete: person(id + '-red'), blueAthlete: person(id + '-blue'),
  }));
  const photos = () => Array.from(new Set(tree.root.findAllByType('img').map(image => image.props.src))).sort();
  await mount(...cards);
  expect(photos()).toEqual(['/one-blue.jpg', '/one-red.jpg', '/two-blue.jpg', '/two-red.jpg']);
  expect(tree.root.findByProps({ href: '/events/cup/athletes/three-red' })).toBeDefined();
  swipe('two');
  await advance();
  expect(photos()).toEqual(['/three-blue.jpg', '/three-red.jpg', '/two-blue.jpg', '/two-red.jpg']);
  swipe('one');
  await advance();
  expect(photos()).toEqual(['/one-blue.jpg', '/one-red.jpg', '/two-blue.jpg', '/two-red.jpg']);
});

it('открывает профиль с табло и с видео, при возврате оставляет ту же запись со звуком', async () => {
  await mount({ ...finished, redAthlete: athlete }, { ...finished, id: 'two', blueAthlete: athlete, recording: clip });
  const path = '/events/cup/athletes/red';
  expect(current().findByType('a').props.href).toBe(path);
  swipe('two');
  await advance();
  expect(current().findByType('a').props.href).toBe(path);
  click('Включить звук');
  mockPath = path;
  act(() => tree.update(page()));
  expect(videos[0].pause).toHaveBeenCalled();
  expect(videos[0].muted).toBe(true);
  expect(history.replaceState).toHaveBeenCalledWith({ boutReturn: { filters: {}, activeId: 'two', sound: true } }, '');
  mockPath = '/events/cup';
  act(() => tree.update(page()));
  expect(current().props['data-bout-id']).toBe('two');
  expect(videos).toHaveLength(1);
  expect(videos[0].muted).toBe(false);
  expect(videos[0].load).not.toHaveBeenCalled();
});

it.each([
  ['единичный 429', 429, null, 2, true],
  ['повторный 429', 429, null, 2, false],
  ['сервер задал паузу', 429, '60', 1, false],
  ['другая ошибка', 500, null, 1, false],
] as const)('при открытии ленты восстанавливает только единичный отказ — %s', async (_, status, pause, calls, loaded) => {
  let attempts = 0;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async path => {
    if (path === '/api' + url) return Response.json({ venues: [] });
    if (path !== '/api' + url + '/bouts') throw new Error(String(path));
    if (++attempts === 2 && loaded) return Response.json({ items: [finished], nextCursor: null });
    return new Response('busy', { status, headers: pause ? { 'Retry-After': pause } : {} });
  });
  act(() => { tree = create(page()); });
  await advance(500);
  expect(attempts).toBe(1);
  await advance(3500);
  expect(attempts).toBe(calls);
  if (loaded) expect(current().props['data-bout-id']).toBe('one');
  else expect(tree.root.findByProps({ children: 'Повторить' })).toBeDefined();
});

it('показывает преимущество на боковом табло и неявку без нулевого счёта в списке', async () => {
  Object.assign(navigator, { userAgent: 'Desktop' });
  await mount(
    { ...live, redAthlete: athlete },
    { ...finished, id: 'two', startedAt: null, redScore: 0, blueScore: 0, victoryMethod: 'walkover', winner: 'blue' },
  );
  update({ ...live, revision: 2, redScore: 1, blueScore: 1, leader: 'red' });
  expect(tree.root.findByProps({ children: 'Лидер · Иванов' })).toBeDefined();
  const list = tree.root.findByProps({ 'aria-label': 'Список схваток' });
  const result = list.findAllByType('li')[1];
  expect(result.findByProps({ children: 'Неявка' })).toBeDefined();
  expect(result.findByProps({ children: 'Победитель · Синий угол' })).toBeDefined();
  expect(result.findAllByType('span').map(node => node.children.join(''))).not.toContain('0');
});

it('на десктопе список переключает плеер и табло, а прокрутка ленты меняет выделенный результат', async () => {
  Object.assign(navigator, { userAgent: 'Desktop' });
  const second = { ...finished, id: 'two', recording: clip, redAthlete: athlete };
  await mount(live, second);
  expect(tree.root.findByType('main').props['aria-label']).toBe('Схватки турнира');
  const list = () => tree.root.findByProps({ 'aria-label': 'Список схваток' });
  const rows = () => list().findAllByType('li');
  expect(rows()).toHaveLength(2);
  expect(rows()[0].findByType('button').props['aria-current']).toBe('true');
  jest.spyOn(viewport, 'querySelector').mockReturnValue({ offsetTop: 600 });
  act(() => rows()[1].findByType('button').props.onClick());
  await advance();
  expect(viewport.scrollTop).toBe(600);
  expect(current().props['data-bout-id']).toBe('two');
  expect(rows()[1].findByType('button').props['aria-current']).toBe('true');
  expect(rows()[0].findByType('button').props['aria-current']).toBeUndefined();
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 7 : 2' })).toBeDefined();
  expect(current().findAllByType('video')).toHaveLength(1);
  expect(list().findAllByType('video')).toHaveLength(0);
  swipe('one');
  expect(rows()[0].findByType('button').props['aria-current']).toBe('true');
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 0 : 0' })).toBeDefined();
});

it('показывает панель при расширении окна и сохраняет запись при повторном сужении', async () => {
  Object.assign(navigator, { userAgent: 'Desktop' });
  const media = Object.assign(new EventTarget(), { matches: false });
  Object.assign(window, { matchMedia: () => media });
  await mount(live, { ...finished, id: 'two', recording: clip });
  const list = () => tree.root.findAllByProps({ 'aria-label': 'Список схваток' });
  expect(list()).toHaveLength(0);
  media.matches = true;
  act(() => { media.dispatchEvent(new Event('change')); });
  expect(list()).toHaveLength(1);
  swipe('two');
  const recording = current().findByType('video');
  media.matches = false;
  act(() => { media.dispatchEvent(new Event('change')); });
  expect(list()).toHaveLength(0);
  expect(current().props['data-bout-id']).toBe('two');
  expect(current().findByType('video')).toBe(recording);
});

it('из ленты можно вернуться к обзору турнира или к выбранной афише', async () => {
  await mount(live);
  expect(tree.root.findByProps({ 'aria-label': 'К турниру' }).props.href).toBe('/events/cup');
  act(() => tree.update(page('feed=1&from=posters')));
  const back = tree.root.findByProps({ 'aria-label': 'К афишам' });
  expect(back.props.href).toBe('/events?feed=1');
  const setItem = jest.fn();
  Object.assign(globalThis, { sessionStorage: { setItem } });
  try {
    act(() => back.props.onClick());
    expect(setItem).toHaveBeenCalledWith('tournament-feed:selected-event', 'cup');
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

it.each(['multiview', 'broadcasts', 'recordings'])('из %s открывает видео схватки и возвращает к общему эфиру', async from => {
  Object.assign(globalThis, { localStorage: { getItem: () => 'score', setItem: jest.fn() } });
  try {
    await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=' + from);
    expect(current().findByType('video')).toBeDefined();
    expect(closeMini).toHaveBeenCalledWith(undefined);
    expect(tree.root.findByProps({ 'aria-label': 'К эфиру' }).props).toMatchObject({ href: '/events/cup/multiview', replace: true });
    expect(tree.root.findAllByProps({ 'aria-label': 'Мультивью' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ 'aria-label': 'Режим просмотра' })).toHaveLength(0);
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it('после окончания эфира из записи возвращает к записям того же турнира', async () => {
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=multiview');
  act(() => { client.setQueryData(['public-event', 'cup'], { id: 'cup', venues: [{ id: 'mat', hlsUrl: null }] }); });
  await advance();
  expect(tree.root.findByProps({ 'aria-label': 'К записям' }).props).toMatchObject({ href: '/events/cup?tab=recordings', replace: true });
});

it('показывает табло по времени записи с запасом, паузой, обратной перемоткой и без часов текущего эфира', async () => {
  const start = Date.parse(finished.startedAt!);
  const opening = { ...official(), at: start, delayMs: 8_000 };
  const paused = { ...opening, at: start + 40_000, clock: { ...opening.clock!, running: false, remainingMs: 50_000 } };
  const points = [opening, { ...paused, redScore: 2 },
    { ...paused, at: start + 99_000, redScore: 7, blueScore: 2, winner: 'red' }];
  loadTiming.mockResolvedValue({ videoStartMs: start - 8_000, settings: { venueId: 'mat', overlay: true }, points });
  mockTimelines.set('mat', { history: [{ ...official(), boutId: 'next', redScore: 10 }], offsetMs: 0 });
  await mountPage([{ ...finished, recording: { ...clip, hasTiming: true } }], null, undefined, 'boutId=one&from=multiview');
  await advance();
  const board = () => current().findAll(n => n.props['aria-label']?.startsWith('Счёт на видео'))[0];
  const seek = (valueAsNumber: number) => act(() =>
    current().findByProps({ 'aria-label': 'Позиция в записи' }).props.onChange({ target: { valueAsNumber } }));
  expect(loadTiming).toHaveBeenCalledTimes(1);
  expect(board()).toBeUndefined();
  seek(38);
  expect(board().props['aria-label']).toBe('Счёт на видео 0 : 0');
  expect(board().findByType('time').children).toEqual(['01:00']);
  expect(JSON.stringify(tree.toJSON())).not.toContain('Обновления задерживаются');
  seek(93);
  expect(board().props['aria-label']).toBe('Счёт на видео 2 : 0');
  expect(board().findByType('time').children).toEqual(['00:50']);
  seek(110);
  expect(board().props['aria-label']).toBe('Счёт на видео 7 : 2');
  click('Пауза');
  seek(13);
  await advance(1_000);
  expect(board().findByType('time').children).toEqual(['01:25']);
  expect(board().props['aria-label']).toBe('Счёт на видео 0 : 0');
  click('На весь экран');
  expect(current().findAllByProps({ 'aria-label': 'Счёт 7 : 2' })).toHaveLength(0);
  expect(loadTiming).toHaveBeenCalledTimes(1);
});

it('продолжает показ записи при недоступности истории табло', async () => {
  loadTiming.mockRejectedValue(new Error('Нет доступа'));
  await mountPage([{ ...finished, recording: { ...clip, hasTiming: true } }], null, undefined, 'boutId=one&from=multiview');
  await advance();
  expect(loadTiming).toHaveBeenCalled();
  expect(current().findByType('video')).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('Счёт на видео');
});

it('встраивает управление в видео и переворачивает запись свайпом без потери позиции и паузы', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: true, highlights: [] });
  await mountPage([{ ...finished, recording: clip, blueAthlete: athlete, winner: 'blue', victoryMethod: 'fall' }],
    null, undefined, 'boutId=one&from=recordings');
  const media = () => current().findByProps({ 'data-bout-media': 'inline' });
  const controls = media().findByProps({ className: 'player-controls' });
  for (const label of ['Пауза', 'На весь экран', 'Включить звук', 'Позиция в записи']) {
    expect(controls.findByProps({ 'aria-label': label })).toBeDefined();
  }
  expect(current().findByProps({ 'aria-label': 'Комментарии' })).toBeDefined();
  expect(current().findByProps({ 'aria-label': 'Поставить лайк' })).toBeDefined();
  click('Пауза');
  const video = videos[0];
  video.currentTime = 31;
  const slide = (dy: number, onSlider = false) => {
    const target = { closest: () => onSlider };
    act(() => media().props.onTouchStart({ target, touches: [{ clientX: 240, clientY: 100 }] }));
    act(() => media().props.onTouchEnd({ touches: [], changedTouches: [{ clientX: 125, clientY: 100 + dy }],
      preventDefault() {} }));
  };
  slide(0, true);
  slide(170);
  expect(loadMoments).not.toHaveBeenCalled();
  slide(12);
  expect(loadMoments).toHaveBeenCalledTimes(1);
  expect(media().findByProps({ 'aria-label': 'К схватке' })).toBeDefined();
  expect(media().findByProps({ children: 'Игорь Иванов' })).toBeDefined();
  expect(media().findByProps({ children: 'Туше · Север' })).toBeDefined();
  slide(0);
  expect(media().findByProps({ 'aria-label': 'Продолжить' })).toBeDefined();
  expect(videos).toHaveLength(1);
  expect(video.currentTime).toBe(31);
  click('О схватке');
  click('К схватке');
  expect(media().findByProps({ 'aria-label': 'Продолжить' })).toBeDefined();
});

it('при запуске с начала повторяет потерянный переход WebKit один раз и оставляет ручную перемотку', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: true, highlights: [] });
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=recordings');
  const video = videos[0];
  video.currentTime = 21;
  const replay = () => {
    click('О схватке');
    const button = current().findAllByType('button').find(node => node.children.includes('Смотреть запись целиком'))!;
    act(() => button.props.onClick());
  };
  const seeked = (position: number) => act(() => {
    video.currentTime = position;
    video.dispatchEvent(new Event('seeked'));
  });
  replay();
  expect(video.currentTime).toBe(0);
  seeked(21);
  expect(video.currentTime).toBe(0);
  seeked(8);
  expect(video.currentTime).toBe(8);
  replay();
  act(() => current().findByProps({ 'aria-label': 'Позиция в записи' }).props.onChange({ target: { valueAsNumber: 14 } }));
  seeked(14);
  expect(video.currentTime).toBe(14);
});

it('по кнопке прокручивает к обсуждению под записью, повторно возвращает к его началу без потери страниц', async () => {
  const path = url + '/bouts/one/comments';
  const item = { id: 'a', text: 'Бросок', author: 'Зритель', createdAt: finished.endedAt, mine: false };
  loadComments.mockResolvedValueOnce({ signedIn: false, items: [item], nextCursor: 'next' })
    .mockResolvedValueOnce({ signedIn: false, items: [{ ...item, id: 'b', text: 'Мост' }], nextCursor: null });
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=recordings');
  expect(loadComments).not.toHaveBeenCalled();
  const video = current().findByType('video');
  click('Комментарии');
  await advance();
  expect(loadComments).toHaveBeenCalledWith(path);
  const section = current().findByProps({ 'aria-label': 'Комментарии к схватке' });
  expect(section.type).toBe('section');
  expect(current().findAllByType('dialog')).toHaveLength(0);
  expect(current().findAllByProps({ 'aria-label': 'Закрыть комментарии' })).toHaveLength(0);
  expect(discussion.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(discussion.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
  expect(current().findByProps({ href: '/profile' }).children).toContain('Войдите');
  expect(current().findAllByType('textarea')).toHaveLength(0);
  act(() => current().findByProps({ children: 'Показать ещё' }).props.onClick());
  await advance();
  expect(loadComments).toHaveBeenLastCalledWith(path + '?cursor=next');
  const panel = current().findByProps({ 'aria-label': 'Обсуждение записи' });
  expect(panel.findAllByType('p').map(p => p.children.join(''))).toEqual(['Бросок', 'Мост']);
  expect(discussion.scrollIntoView).toHaveBeenCalledTimes(1);
  click('Комментарии');
  await advance();
  expect(discussion.scrollIntoView).toHaveBeenCalledTimes(2);
  expect(current().findByProps({ 'aria-label': 'Обсуждение записи' })).toBe(panel);
  expect(loadComments).toHaveBeenCalledTimes(2);
  expect(current().findByType('video')).toBe(video);
  expect(current().findByProps({ 'aria-label': 'Пауза' })).toBeDefined();
});

it('из полного экрана переходит к пустому обсуждению и сохраняет паузу, позицию и прямой возврат в эфир', async () => {
  loadComments.mockResolvedValue({ signedIn: false, items: [], nextCursor: null });
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=multiview');
  click('Пауза');
  videos[0].currentTime = 27;
  click('На весь экран');
  expect(current().findByProps({ 'data-bout-media': 'full' })).toBeDefined();
  click('Комментарии');
  await advance();
  expect(current().findByProps({ 'data-bout-media': 'inline' })).toBeDefined();
  expect(discussion.scrollIntoView).toHaveBeenCalledTimes(1);
  expect(current().findByProps({ children: 'Оставьте первый комментарий' })).toBeDefined();
  expect(tree.root.findByProps({ 'aria-label': 'К эфиру' }).props.href).toBe('/events/cup/multiview');
  expect(videos).toHaveLength(1);
  expect(videos[0].currentTime).toBe(27);
  expect(current().findByProps({ 'aria-label': 'Продолжить' })).toBeDefined();
});

it('при повороте телефона сохраняет обсуждение, а после прокрутки к видео снова разворачивает его', async () => {
  loadComments.mockResolvedValue({ signedIn: false, items: [], nextCursor: null });
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=multiview');
  Object.assign(window, { matchMedia: (query: string) => ({ matches: !query.includes('reduced-motion') }) });
  click('Комментарии');
  await advance();
  expect(discussion.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  const article = { scrollTop: 340 };
  Object.assign(document, { querySelector: (selector: string) =>
    selector === '[data-bout-recording]' ? { closest: () => article } : null });
  rotate('landscape-primary');
  await advance(50);
  expect(current().findByProps({ 'data-bout-media': 'inline' })).toBeDefined();
  expect(discussion.scrollIntoView).toHaveBeenCalledTimes(1);
  rotate('portrait-primary');
  article.scrollTop = 0;
  rotate('landscape-primary');
  await advance(50);
  expect(current().findByProps({ 'data-bout-media': 'full' })).toBeDefined();
  expect(loadComments).toHaveBeenCalledTimes(1);
});

it('показывает отключённое организатором обсуждение без формы и не останавливает запись', async () => {
  loadComments.mockRejectedValue(new ApiRequestError(403, 'COMMENTS_DISABLED', 'Нет доступа'));
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=recordings');
  click('Комментарии');
  await advance();
  expect(current().findByProps({ children: 'Обсуждение отключено организатором.' })).toBeDefined();
  expect(current().findAllByType('textarea')).toHaveLength(0);
  expect(current().findByProps({ 'aria-label': 'Пауза' })).toBeDefined();
});

it('добавляет и удаляет свой комментарий, оставляя несохранённый текст при сбое', async () => {
  const path = url + '/bouts/one/comments';
  loadComments.mockResolvedValue({ signedIn: true, items: [], nextCursor: null });
  const post = jest.spyOn(api, 'post').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
    id: 'mine', text: 'Бросок', author: 'Зритель', mine: true, createdAt: finished.endedAt,
  });
  const remove = jest.spyOn(api, 'delete').mockResolvedValue(undefined);
  await mountPage([{ ...finished, recording: clip }], null, undefined, 'boutId=one&from=multiview');
  click('Комментарии');
  await advance();
  const input = current().findByType('textarea');
  const send = () => act(() => current().findByType('form').props.onSubmit({ preventDefault() {} }));
  act(() => input.props.onChange({ target: { value: ' Бросок ' } }));
  send();
  await advance();
  expect(input.props.value).toBe(' Бросок ');
  expect(post).toHaveBeenCalledWith(path, { text: 'Бросок' });
  send();
  await advance();
  expect(input.props.value).toBe('');
  click('Удалить свой комментарий');
  await advance();
  expect(remove).toHaveBeenCalledWith(path + '/mine');
  expect(current().findByProps({ children: 'Оставьте первый комментарий' })).toBeDefined();
});

it('на странице записи открывает обе стороны, стадию и перемотку, сохраняет паузу в полном экране', async () => {
  const bout = { ...finished, recording: clip, stage: '1/4 Final', redAthlete: athlete,
    blueAthlete: { ...athlete, id: 'blue', firstName: 'Олег', lastName: 'Петров' } };
  await mountPage([bout], null, undefined, 'boutId=one&from=multiview');
  expect(loadTiming).not.toHaveBeenCalled();
  const video = videos[0];
  video.currentTime = 36;
  act(() => { video.dispatchEvent(new Event('timeupdate')); });
  const slider = () => current().findByProps({ 'aria-label': 'Позиция в записи' });
  expect(slider().props['aria-valuetext']).toBe('0:36 из 2:00');
  const times = () => current().findByProps({ className: 'player-time' }).findAllByType('span');
  expect(times().map(span => span.children[0])).toEqual(['0:36', '2:00']);
  for (const id of ['red', 'blue']) expect(current().findByProps({ href: '/events/cup/athletes/' + id })).toBeDefined();
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('1/4 финала · Ковёр 1');
  expect(text).toContain('Олег Петров');
  click('Пауза');
  act(() => slider().props.onChange({ target: { valueAsNumber: 70 } }));
  expect(video.currentTime).toBe(70);
  expect(times().map(span => span.children[0])).toEqual(['1:10', '2:00']);
  canvasHeight = 840;
  click('На весь экран');
  await advance(50);
  expect(drawImage).toHaveBeenCalledWith(video, 640, 360, 640, 360, 0, 240, 640, 360);
  expect(slider()).toBeDefined();
  expect(current().findByProps({ 'aria-label': 'Продолжить' })).toBeDefined();
  click('Продолжить');
  expect(videos).toHaveLength(1);
});

it('сохраняет мини-плеер при обычном переходе в ленту турнира', async () => {
  await mount(live);
  expect(closeMini).not.toHaveBeenCalled();
});

it('для ссылки на схватку игнорирует фильтры ковра и не перезаписывает их', async () => {
  Object.assign(navigator, { userAgent: 'Desktop' });
  const storage = { getItem: jest.fn(() => 'venueNumber=2'), setItem: jest.fn() };
  Object.assign(globalThis, { localStorage: storage });
  const get = jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { venues: [] };
    if (path === url + '/bouts?boutId=one') return { items: [finished], nextCursor: null };
    throw new Error(path);
  });
  try {
    act(() => { tree = create(page('boutId=one&venueNumber=3')); });
    await advance();
    expect(current().props['data-bout-id']).toBe('one');
    expect(get).toHaveBeenCalledWith(url + '/bouts?boutId=one', expect.anything());
    expect(tree.root.findByProps({ href: '/events/cup?feed=1' }).props['aria-label']).toBe('К ленте турнира');
    expect(tree.root.findAllByProps({ 'aria-label': 'Список схваток' })).toHaveLength(0);
    expect(storage.setItem).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it('поворот и свайп сохраняют режим и звук, обрезая только выбранную четверть и затем полный кадр', async () => {
  await mount(live, { ...finished, id: 'two', recording: { ...clip, quad: null } });
  click('Включить звук');
  canvasHeight = 320;
  rotate('landscape-primary');
  await advance(50);
  expect(drawImage).toHaveBeenCalledWith(videos[0], 0, 20, 640, 320, 0, 0, 640, 320);
  update({ ...live, revision: 2, redScore: 4 });
  expect(current().findByProps({ 'aria-label': 'Счёт 4 : 0' })).toBeDefined();
  swipe('two');
  await advance();
  expect(videos).toHaveLength(2);
  expect(videos[1].muted).toBe(false);
  expect(drawImage).toHaveBeenCalledWith(videos[1], 0, 40, 1280, 640, 0, 0, 640, 320);
  click(exitLabel);
  canvasHeight = 360;
  await advance();
  expect(current().findByProps({ 'aria-label': 'На весь экран' })).toBeDefined();
  click('На весь экран');
  rotate('portrait-primary');
  expect(current().props['data-bout-id']).toBe('two');
  expect(current().findByProps({ 'aria-label': 'На весь экран' })).toBeDefined();
  expect(videos[1].load).not.toHaveBeenCalled();
});

it('не раскрывает табло без видео и позволяет повторить запись и выйти после её окончания', async () => {
  orientation.type = 'landscape-primary';
  await mount(finished, { ...finished, id: 'two', recording: clip });
  expect(current().findByProps({ 'aria-label': 'На весь экран' }).props.disabled).toBe(true);
  swipe('two');
  await advance(50);
  act(() => tree.root.findByType('video').props.onEnded());
  expect(current().findByProps({ 'aria-label': exitLabel })).toBeDefined();
  act(() => current().findByProps({ children: 'Смотреть запись ещё раз' }).props.onClick());
  await advance();
  act(() => { document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); });
  expect(current().findByProps({ 'aria-label': 'На весь экран' }).props.disabled).toBe(false);
  expect(videos).toHaveLength(2);
});

it('не перекрывает поиск, если пользователь поставил фокус до первого кадра', async () => {
  orientation.type = 'landscape-primary';
  await mount(finished, { ...finished, id: 'two', recording: clip });
  Object.assign(document, { activeElement: { matches: () => true } });
  swipe('two');
  await advance(50);
  expect(current().findByProps({ 'aria-label': 'На весь экран' }).props.disabled).toBe(false);
  Object.assign(document, { activeElement: null });
  click('На весь экран');
  expect(current().findByProps({ 'aria-label': exitLabel })).toBeDefined();
});

it('даёт повторить догрузку поверх полноэкранного видео, сохраняя открытую схватку', async () => {
  loadNext.mockRejectedValue(new Error('offline'));
  await mountPage([live], 'next');
  click('На весь экран');
  await advance();
  const retry = tree.root.findByProps({ children: 'Повторить' });
  expect(retry.parent!.props.className).toContain('fixed');
  loadNext.mockResolvedValueOnce({ items: [{ ...live, id: 'two' }], nextCursor: null });
  act(() => retry.props.onClick());
  await advance();
  expect(loadNext).toHaveBeenCalledTimes(2);
  expect(current().props['data-bout-id']).toBe('one');
  expect(current().findByProps({ 'aria-label': exitLabel })).toBeDefined();
  expect(tree.root.findAllByProps({ children: 'Повторить' })).toHaveLength(0);
});

it.each([
  ['Windows NT', undefined],
  ['iPad Mobile', undefined],
  ['Android Mobile', false],
])('вне телефона разворачивает видео только по кнопке (%s, %s)', async (userAgent, mobile) => {
  Object.assign(navigator, { userAgent, userAgentData: { mobile } });
  await mount(live);
  rotate('landscape-primary');
  await advance();
  click('На весь экран');
  click(exitLabel);
  expect(videos).toHaveLength(1);
});

it('доворачивает прокрутку после scrollend и возвращает выбранную карточку при изменении высоты', async () => {
  await mount(live, { ...finished, id: 'two', recording: clip });
  click('На весь экран');
  viewport.scrollTop = 470;
  swipe('two');
  expect(viewport.scrollTop).toBe(470);
  viewport.dispatchEvent(new Event('scrollend'));
  expect(viewport.scrollTop).toBe(600);
  viewport.clientHeight = 390;
  jest.spyOn(viewport, 'querySelector').mockReturnValue({ offsetTop: 390 });
  resizeFeed();
  expect(viewport.scrollTop).toBe(390);
  expect(current().props['data-bout-id']).toBe('two');
});

it('сменяет эфир на итог и запись той же схватки без обновления страниц ленты', async () => {
  loadCard.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [{ ...finished, endedAt: live.startedAt, recording: clip }] })
    .mockResolvedValueOnce({ items: [{ ...finished, recording: clip }] });
  await mount(live);
  expect(videos[0].src).toBe(live.hlsUrl);
  update(finished);
  expect(videos[0].load).toHaveBeenCalled();
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(tree.root.findByProps({ type: 'button', 'aria-label': 'Чат турнира' }).props.disabled).toBe(true);
  expect(tree.root.findAllByType('span').map(node => node.children.join(''))).toEqual(expect.arrayContaining(['7', '2']));
  await advance(10_100);
  expect(videos).toHaveLength(1);
  await advance(10_100);
  expect(videos[1].src).toBe(clip.hlsUrl);
  await advance();
  expect(drawImage).toHaveBeenCalledWith(videos[1], 640, 360, 640, 360, 0, 0, 640, 360);
  expect(tree.root.findByProps({ 'aria-label': 'Счёт 7 : 2' })).toBeDefined();
  act(() => tree.root.findByType('video').props.onEnded());
  hideTab(true);
  hideTab(false);
  await advance(60_000);
  expect(videos).toHaveLength(2);
  expect(loadCard).toHaveBeenCalledTimes(3);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url + '/bouts')).toHaveLength(1);
  const replay = tree.root.findByProps({ children: 'Смотреть запись ещё раз' });
  act(() => replay.props.onClick());
  expect(videos[2].src).toBe(clip.hlsUrl);
});

it('отменяет поиск при отмене финиша и отбрасывает старый клип при новом финише', async () => {
  loadCard.mockReturnValue(new Promise(() => {}));
  await mount({ ...finished, recording: clip });
  expect(videos[0].src).toBe(clip.hlsUrl);
  update({ ...live, revision: 3 });
  expect(videos[1].src).toBe(live.hlsUrl);
  update({ ...finished, revision: 4, endedAt: '2026-12-14T04:03:00Z' });
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  update({ ...live, revision: 5 });
  expect(loadCard.mock.calls[0][0].aborted).toBe(true);
  expect(videos[2].src).toBe(live.hlsUrl);
});

it('отдаёт полосу активной записи до первого кадра и сразу после него начинает подгрузку', async () => {
  canvasHeight = 0;
  const second = { ...finished, id: 'two', recording: { hlsUrl: '/two/vod.m3u8', quad: null } };
  await mount({ ...finished, recording: clip }, second);
  await advance(300);
  expect(videos.map(video => video.src)).toEqual([clip.hlsUrl]);
  canvasHeight = 360;
  await advance();
  expect(videos.map(video => video.src)).toEqual([clip.hlsUrl, second.recording.hlsUrl]);
  expect(videos[1].muted).toBe(true);
  expect(videos[1].play).not.toHaveBeenCalled();
});

it('не блокирует подгрузку дольше секунды, если активное видео не запускается', async () => {
  canvasHeight = 0;
  await mount(live, { ...finished, id: 'two', recording: clip });
  expect(videos).toHaveLength(1);
  await advance(1_000);
  expect(videos[1].src).toBe(clip.hlsUrl);
  expect(videos[1].play).not.toHaveBeenCalled();
});

it('подгружает только следующую запись без звука, при свайпе передаёт звук и показывает полный кадр', async () => {
  const second = { ...finished, id: 'two', recording: { hlsUrl: '/two/vod.m3u8', quad: null } };
  await mount(live, second, { ...finished, id: 'three', recording: clip });
  expect(videos.map(video => video.muted)).toEqual([true, true]);
  swipe('two', 0.2);
  expect(videos[1].play).not.toHaveBeenCalled();
  act(() => tree.root.findAllByProps({ 'aria-label': 'Включить звук' })[0].props.onClick());
  expect(videos[0].muted).toBe(false);
  swipe('two');
  await advance();
  expect(videos[0].load).toHaveBeenCalled();
  expect(videos[1].play).toHaveBeenCalled();
  expect(videos[1].muted).toBe(false);
  expect(videos[2].muted).toBe(true);
  expect(drawImage).toHaveBeenCalledWith(videos[1], 0, 0, 1280, 720, 0, 0, 640, 360);
  hideTab(true);
  expect(tree.root.findAllByType('video')).toHaveLength(1);
  expect(videos[1].muted).toBe(true);
  expect(videos[1].pause).toHaveBeenCalled();
  hideTab(false);
  expect(videos[1].muted).toBe(false);
  expect(videos[1].load).not.toHaveBeenCalled();
});

it('сохраняет открытый чат с черновиком, когда зритель сворачивает вкладку', async () => {
  await mount(live);
  act(() => tree.root.findByProps({ type: 'button', 'aria-label': 'Чат турнира' }).props.onClick());
  const input = tree.root.findByType('input');
  hideTab(true);
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  hideTab(false);
  expect(tree.root.findByType('input')).toBe(input);
});

it('отменяет поиск записи в фоне и учитывает новый ответ ленты без клипа', async () => {
  loadCard.mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ items: [{ ...finished, recording: clip }] });
  await mount(live);
  update(finished);
  hideTab(true);
  expect(loadCard.mock.calls[0][0].aborted).toBe(true);
  await advance(30_000);
  expect(loadCard).toHaveBeenCalledTimes(1);
  hideTab(false);
  await advance();
  expect(videos.at(-1)?.src).toBe(clip.hlsUrl);
  jest.mocked(api.get).mockResolvedValue({ items: [finished], nextCursor: null });
  await act(async () => { await client.refetchQueries({ queryKey: ['public-bouts'] }); });
  await advance();
  expect(tree.root.findAllByType('video')).toHaveLength(0);
  expect(loadCard).toHaveBeenCalledTimes(2);
});

it('не опрашивает архив без записи после 48 часов, в том числе при повторном свайпе', async () => {
  jest.setSystemTime(Date.parse(finished.endedAt!) + 48 * 60 * 60_000);
  await mount(finished, { ...finished, id: 'two' });
  swipe('two');
  swipe('one');
  await advance(65_000);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path.includes('boutId='))).toHaveLength(0);
});

it('проверяет позднюю запись раз в минуту и прекращает запросы после свайпа на итог без старта', async () => {
  jest.setSystemTime(Date.parse(finished.endedAt!) + 6 * 60_000);
  loadCard.mockResolvedValue({ items: [finished] });
  await mount(finished, { ...finished, id: 'two', startedAt: null });
  await advance(59_000);
  expect(loadCard).not.toHaveBeenCalled();
  await advance(1_000);
  expect(loadCard).toHaveBeenCalledTimes(1);
  swipe('two');
  swipe('one');
  await advance();
  expect(loadCard).toHaveBeenCalledTimes(1);
  swipe('two');
  await advance(120_000);
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path.includes('boutId='))).toHaveLength(1);
  expect(videos).toHaveLength(0);
});

it('при ошибке записи оставляет итог без автоматического перезапуска и без эфира ковра', async () => {
  await mount({ ...finished, recording: clip });
  act(() => tree.root.findByType('video').props.onError());
  await advance(30_000);
  expect(videos).toHaveLength(1);
  expect(tree.root.findByType('h2').children).toEqual(['Табло']);
  expect(tree.root.findByProps({ 'aria-label': 'На весь экран' }).props.disabled).toBe(true);
  act(() => tree.root.findByProps({ children: 'Повторить загрузку записи' }).props.onClick());
  expect(videos[1].src).toBe(clip.hlsUrl);
});

it.each([false, true])('гостю предлагает вход в диалоге Афиши, не меняет счётчик (полный экран: %s)', async expanded => {
  const put = jest.spyOn(api, 'put').mockRejectedValue(new ApiRequestError(401, undefined, 'Войдите'));
  await mount(live);
  if (expanded) click('На весь экран');
  click('Поставить лайк');
  await advance();
  expect(put).toHaveBeenCalledWith(url + '/bouts/one/like');
  const prompt = current().findByProps({ 'aria-label': 'Действие с аккаунтом' });
  expect(prompt.props.className.split(' ')).toContain('af');
  expect(prompt.findByProps({ href: '/profile' }).children).toContain('Войти');
  act(() => prompt.findByType('button').props.onClick());
  await advance();
  expect(current().findAllByProps({ 'aria-label': 'Действие с аккаунтом' })).toHaveLength(0);
  expect(Boolean(tree.root.findByType('main').props['data-bout-expanded'])).toBe(expanded);
  expect(current().findByProps({ 'aria-label': 'Поставить лайк' }).props['aria-pressed']).toBe(false);
});

it('ставит и снимает лайк с серверным счётчиком во всех фильтрах без перезагрузки ленты', async () => {
  const put = jest.spyOn(api, 'put').mockResolvedValue({ liked: true, likeCount: 7 });
  const remove = jest.spyOn(api, 'delete').mockResolvedValue({ liked: false, likeCount: 6 });
  const filtered = ['public-bouts', 'cup', 'q=test'];
  client.setQueryData(filtered, { pages: [{ items: [live] }] });
  await mount(live);
  click('Поставить лайк');
  await advance();
  expect(put).toHaveBeenCalledTimes(1);
  expect(current().findByProps({ 'aria-label': 'Убрать лайк' }).props['aria-pressed']).toBe(true);
  expect(client.getQueryData(filtered)).toMatchObject({ pages: [{ items: [{ liked: true, likeCount: 7 }] }] });
  click('Убрать лайк');
  await advance();
  expect(remove).toHaveBeenCalledWith(url + '/bouts/one/like');
  expect(client.getQueryData(filtered)).toMatchObject({ pages: [{ items: [{ liked: false, likeCount: 6 }] }] });
  expect(jest.mocked(api.get).mock.calls.filter(([path]) => path === url + '/bouts')).toHaveLength(1);
});

it('подписка обновляет шапку, помечает устаревшими все режимы ленты и список профиля', async () => {
  const put = jest.spyOn(api, 'put').mockResolvedValue({ subscribed: true });
  const remove = jest.spyOn(api, 'delete').mockResolvedValue({ subscribed: false });
  const keys = [
    ['public-event-feed', 'live'], ['public-event-feed', 'upcoming'], ['event-subscriptions', 'me'], ['public-live-streams'],
  ];
  for (const key of keys) client.setQueryData(key, { pages: [{ items: [{ id: 'cup', subscribed: false }] }] });
  await mount(live);
  act(() => tree.root.findByProps({ 'aria-label': 'Подписаться' }).props.onClick());
  await advance();
  expect(put).toHaveBeenCalledWith(url + '/subscription');
  expect(client.getQueryData(['public-event', 'cup'])).toMatchObject({ subscribed: true });
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  act(() => tree.root.findByProps({ 'aria-label': 'Отписаться' }).props.onClick());
  await advance();
  expect(remove).toHaveBeenCalledWith(url + '/subscription');
  expect(client.getQueryData(['public-event', 'cup'])).toMatchObject({ subscribed: false });
});

it('обновляет подписку по подтверждённой внешней ссылке, сохраняя состояние других турниров', async () => {
  const put = jest.spyOn(api, 'put').mockResolvedValue({ subscribed: true });
  const external = ['public-event', 'uww:1:cup', 'world'];
  const other = ['public-event', 'uww:2:other', 'world'];
  client.setQueryData(external, { id: 'cup', subscribed: false });
  client.setQueryData(other, { id: 'other', subscribed: false });
  await mount(live);
  act(() => tree.root.findByProps({ 'aria-label': 'Подписаться' }).props.onClick());
  await advance();
  expect(put).toHaveBeenCalledWith(url + '/subscription');
  expect(client.getQueryData(external)).toMatchObject({ id: 'cup', subscribed: true });
  expect(client.getQueryData(other)).toMatchObject({ id: 'other', subscribed: false });
});

it('догрузка следующей страницы сохраняет лайк на предыдущей', async () => {
  let finish!: () => void;
  const next = { items: [{ ...live, id: 'two' }], nextCursor: null };
  loadNext.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(next); }))
    .mockResolvedValue(next);
  jest.spyOn(api, 'put').mockResolvedValue({ liked: true, likeCount: 7 });
  await mountPage([live], 'next');
  expect(loadNext).toHaveBeenCalledTimes(1);
  click('Поставить лайк');
  await advance();
  finish();
  await advance();
  expect(tree.root.findAllByType('article')).toHaveLength(2);
  expect(current().findByProps({ 'aria-label': 'Убрать лайк' }).props['aria-pressed']).toBe(true);
});

it('запоздалый опрос ковров не отменяет подписку в шапке', async () => {
  jest.spyOn(api, 'put').mockResolvedValue({ subscribed: true });
  await mount(live);
  let finish!: () => void;
  jest.mocked(api.get).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ subscribed: false, venues: [] });
  }));
  await advance(3_000);
  act(() => tree.root.findByProps({ 'aria-label': 'Подписаться' }).props.onClick());
  await advance();
  finish();
  await advance();
  expect(tree.root.findByProps({ 'aria-label': 'Отписаться' }).props['aria-pressed']).toBe(true);
});

it('во время сохранения лайка открытый фильтр получает первую страницу без зависания', async () => {
  let finish!: () => void;
  jest.spyOn(api, 'put').mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ liked: true, likeCount: 1 });
  }));
  await mount(live);
  click('Поставить лайк');
  await advance();
  jest.mocked(api.get).mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ items: [{ ...live, liked: true, likeCount: 1 }], nextCursor: null });
  act(() => tree.update(page('venueNumber=1')));
  await advance();
  expect(tree.root.findAllByType('article')).toHaveLength(0);
  finish();
  await advance();
  expect(current().findByProps({ 'aria-label': 'Убрать лайк' }).props['aria-pressed']).toBe(true);
});

it('показывает партнёра на обеих сторонах и начинает всю запись с нуля без второго плеера', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: true, highlights: [] });
  await mountPage([{ ...finished, recording: clip }], null, partner);
  expect(current().findByProps({ src: partner.logoUrl })).toBeDefined();
  expect(loadMoments).not.toHaveBeenCalled();
  videos[0].currentTime = 25;
  click('О схватке');
  await advance();
  expect(loadMoments).toHaveBeenCalledTimes(1);
  expect(current().findByProps({ children: partner.text })).toBeDefined();
  expect(current().findByProps({ href: partner.link }).props).toMatchObject({
    target: '_blank', rel: 'noopener noreferrer sponsored',
  });
  expect(current().findAllByProps({ children: 'Лучшие моменты' })).toHaveLength(0);
  const full = current().findAllByType('button').find((button) => button.children.includes('Смотреть запись целиком'));
  act(() => full!.props.onClick());
  expect(videos).toHaveLength(1);
  expect(videos[0].currentTime).toBe(0);
  expect(current().findByProps({ 'aria-label': 'О схватке' })).toBeDefined();
});

it('помечает запись до обрыва и не обещает на обороте полную схватку', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: true, highlights: [] });
  await mount({ ...finished, recording: { ...clip, partial: true } });
  expect(current().findByProps({ children: 'Запись до обрыва' })).toBeDefined();
  click('О схватке');
  await advance();
  const buttons = current().findAllByType('button');
  expect(buttons.some(button => button.children.includes('Смотреть запись целиком'))).toBe(false);
  const replay = buttons.find(button => button.children.includes('Смотреть запись до обрыва'));
  act(() => replay!.props.onClick());
  expect(videos).toHaveLength(1);
  expect(videos[0].src).toBe(clip.hlsUrl);
});

it('проигрывает границы момента из API и возвращает к подборке', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: true, highlights: [{
    actionId: 'act', points: 2, corner: 'red', startsAt: '2026-12-14T04:00:15Z', endsAt: '2026-12-14T04:00:30Z',
  }] });
  await mount({ ...finished, recording: clip });
  click('О схватке');
  await advance();
  act(() => current().findByProps({ children: 'Лучшие моменты' }).parent!.findByType('button').props.onClick());
  expect(videos[0].currentTime).toBe(15);
  act(() => {
    videos[0].currentTime = 30;
    videos[0].dispatchEvent(new Event('timeupdate'));
  });
  expect(current().findByProps({ 'aria-label': 'К схватке' })).toBeDefined();
  expect(videos[0].pause).toHaveBeenCalled();
});

it('не предлагает закрытую запись и не ищет моменты без записи', async () => {
  loadMoments.mockResolvedValue({ recordingAvailable: false, highlights: [] });
  await mount({ ...finished, recording: clip }, { ...finished, id: 'two' });
  click('О схватке');
  await advance();
  expect(current().findByProps({ children: 'Запись недоступна.' })).toBeDefined();
  swipe('two');
  click('О схватке');
  expect(current().findByProps({ children: 'Записи схватки пока нет.' })).toBeDefined();
  expect(loadMoments).toHaveBeenCalledTimes(1);
});

it('оставляет канал партнёра на платформе и не предлагает запись ожидающей схватки', async () => {
  const local = { ...partner, link: '/watch/club/mat' };
  await mountPage([{ ...live, status: 'waiting', startedAt: null }], null, local);
  click('О схватке');
  expect(current().findByProps({ href: local.link }).props.target).toBeUndefined();
  expect(current().findByProps({ href: local.link }).children).toEqual(['Открыть канал партнёра']);
  expect(loadMoments).not.toHaveBeenCalled();
});
