import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { OrgOverview } from './OrgOverview';
import { ArchiveView } from './ArchiveView';
import { WatchView } from './WatchView';

const mockParams = new URLSearchParams();
const mockPush = jest.fn();
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useSearchParams: () => mockParams, useRouter: () => ({ push: mockPush }) }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('./Header', () => ({ Header: 'header' }));
jest.mock('./FeedbackButton', () => ({ FeedbackButton: () => null }));
jest.mock('./AdBanner', () => ({ AdBanner: () => null }));
jest.mock('./Chat', () => ({ Chat: 'aside' }));
jest.mock('./MatPlayer', () => 'video');
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: (phone: boolean) => !phone && window.innerWidth >= 768 }));
jest.mock('@/hooks/useQoeBeacon', () => ({ useQoeBeacon: () => ({}) }));
jest.mock('socket.io-client', () => ({ io: () => ({
  on() { return this; }, connect() {}, removeAllListeners() { return this; }, disconnect() {},
}) }));

let client: QueryClient;
let tree: ReactTestRenderer;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['me'], null);
  mockParams.delete('key');
  mockParams.delete('broadcast');
  mockParams.delete('t');
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 800, setInterval, clearInterval }),
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
});

function render(content: React.ReactNode) {
  act(() => { tree = create(<QueryClientProvider client={client}>{content}</QueryClientProvider>); });
  return tree.root;
}

it('с обзора организации можно открыть архив потока, в том числе старого без slug', () => {
  client.setQueryData(['org-overview', 'club'], {
    orgName: 'Клуб', orgSlug: 'club', streams: [
      { streamSlug: 'mat', streamName: 'Ковёр', isLive: false },
      { streamSlug: '', streamName: '', isLive: false },
    ],
  });
  const root = render(<OrgOverview orgSlug="club" />);
  expect(root.findByProps({ href: '/watch/club?view=archive' })).toBeDefined();
  expect(root.findByProps({ href: '/watch/club/mat' })).toBeDefined();
  expect(root.findByProps({ href: '/watch/club/archive' })).toBeDefined();
  expect(root.findAllByProps({ 'data-status': 'broadcasting' })).toHaveLength(0);
});

it('группирует каналы по ID турнира и оставляет прямой просмотр каждого канала и отдельный архив', () => {
  const cup = { id: 'cup', title: 'Кубок' };
  const other = { id: 'other', title: 'Кубок' };
  const streams = [[other], [cup], [cup], undefined].map((tournaments, i) => ({
    streamSlug: 'cam' + i, streamName: 'Ковёр ' + i, isLive: true, hlsUrl: '/' + i, tournaments,
  }));
  client.setQueryData(['org-overview', 'club'], { orgName: 'Клуб', orgSlug: 'club', streams });
  const root = render(<OrgOverview orgSlug="club" />);
  const groups = root.findAllByType('article');
  const links = (i: number) => groups[i].findAllByType('a').map(a => a.props.href);
  expect(links(0)).toEqual(['/events/other/multiview', '/watch/club/cam0']);
  expect(links(1)).toEqual(['/events/cup/multiview', '/watch/club/cam1', '/watch/club/cam2']);
  expect(links(2)).toEqual(['/watch/club/cam3']);
  expect(root.findAllByType('video')).toHaveLength(0);
  act(() => tree.update(<QueryClientProvider client={client}><OrgOverview orgSlug="club" archiveMode /></QueryClientProvider>));
  expect(root.findAllByType('a').filter(a => a.props.href.endsWith('/archive'))).toHaveLength(4);
  expect(root.findAllByType('a').filter(a => a.props.href.includes('/events/'))).toHaveLength(0);
});

it('для одного турнира на всех каналах показывает один вход в мультивью без дублирующей кнопки', () => {
  const streams = ['one', 'two'].map(streamSlug => ({
    streamSlug, isLive: true, hlsUrl: '/' + streamSlug, tournaments: [{ id: 'cup', title: 'Кубок' }],
  }));
  client.setQueryData(['org-overview', 'club'], { orgName: 'Клуб', orgSlug: 'club', streams });
  const root = render(<OrgOverview orgSlug="club" />);
  expect(root.findAllByProps({ href: '/events/cup/multiview' })).toHaveLength(1);
  expect(root.findAllByType('button').filter(b => b.props['aria-expanded'] != null)).toHaveLength(0);
});

it('выбор записи доступен с клавиатуры, сохраняет ключ и не открывает запись в обработке', () => {
  mockParams.set('key', 'test-key');
  mockParams.set('broadcast', 'second');
  const first = {
    id: 'first', title: 'Финал', startedAt: '2026-03-04T10:00:00Z', hasPreview: true,
    hlsUrl: '/recording.m3u8', recording: { status: 'ready', duration: 123 },
  };
  client.setQueryData(['broadcasts', 'club', 'mat', 'test-key'], [
    first, { ...first, id: 'second', title: 'Награждение', recording: { status: 'processing' } },
    { ...first, id: 'third', title: 'Архив', recording: { status: 'failed' } },
  ]);
  const root = render(<ArchiveView orgSlug="club" streamSlug="mat" />);
  expect(root.findByProps({ href: '/watch/club/mat?key=test-key' })).toBeDefined();
  expect(root.findAllByType('video')).toHaveLength(0);
  const [ready, processing, failed] = root.findAllByType('article').map(article => article.findByType('button'));
  expect(ready.findByType('img').props.src).toContain('/broadcasts/first/preview?key=test-key');
  expect(processing.props.disabled).toBe(true);
  expect(processing.findByProps({ className: 'catalog-stamp' }).children).toContain('Подготовка');
  expect(failed.props.disabled).toBe(true);
  expect(failed.findByProps({ className: 'catalog-stamp' }).children).toContain('Запись недоступна');
  act(() => ready.props.onClick());
  expect(root.findByType('video').props.streamUrl).toBe(first.hlsUrl);
  expect(ready.props['aria-pressed']).toBe(true);
  act(() => ready.props.onClick());
  expect(root.findAllByType('video')).toHaveLength(0);
});

it('открывает готовую запись по ссылке из общего архива без пустого сегмента в адресе', () => {
  mockParams.set('broadcast', 'final');
  client.setQueryData(['broadcasts', 'club', '', undefined], [{
    id: 'final', title: 'Финал', startedAt: '2026-03-04T10:00:00Z', hasPreview: true,
    hlsUrl: '/recording.m3u8', recording: { status: 'ready' },
  }]);
  const root = render(<ArchiveView orgSlug="club" streamSlug="" />);
  expect(root.findByProps({ href: '/watch/club' })).toBeDefined();
  expect(root.findByType('img').props.src).toContain('/orgs/club/broadcasts/final/preview');
  expect(root.findByType('video').props.streamUrl).toBe('/recording.m3u8');
});

it.each([false, true])('после ошибки повторяет просмотр с той же камерой и позицией, приватный режим %s', privateMode => {
  Object.assign(window, { innerWidth: 375 });
  mockParams.set('broadcast', 'first');
  mockParams.set('t', '12');
  if (privateMode) mockParams.set('key', 'invite');
  const url = privateMode ? '/private/invite/master.m3u8' : '/master.m3u8';
  const first = {
    id: 'first', title: 'Финал', startedAt: '2026-03-04T10:00:00Z', hlsUrl: url,
    recording: { status: 'ready', duration: 123 },
  };
  client.setQueryData(['broadcasts', 'club', 'mat', privateMode ? 'invite' : undefined], [
    first, { ...first, id: 'next', hlsUrl: '/next.m3u8' },
  ]);
  const seekTo = jest.fn();
  const video = Object.assign(new EventTarget(), { currentTime: 0, readyState: 1, duration: 123, paused: true });
  act(() => {
    tree = create(<QueryClientProvider client={client}><ArchiveView orgSlug="club" streamSlug="mat" /></QueryClientProvider>, {
      createNodeMock: ({ type }) => type === 'video' ? {
        getQualityLevels: () => [], getVideoElement: () => video, seekTo,
      } : null,
    });
  });
  const root = tree.root;
  expect(seekTo.mock.calls).toEqual(privateMode ? [] : [[12]]);
  act(() => root.findByProps({ 'aria-label': 'Камера 2' }).props.onClick());
  act(() => root.findByProps({ 'aria-label': 'На весь экран' }).props.onClick());
  video.currentTime = 121.5;
  act(() => root.findByType('video').props.onPlaybackError());
  expect(root.findAllByType('video')).toHaveLength(0);
  const full = root.findByProps({ 'data-player-full': true });
  expect(full.findByProps({ role: 'alert' }).children).toContain('Не удалось загрузить запись');
  act(() => full.findAllByType('button').find(b => b.children.includes('Повторить'))!.props.onClick());
  expect(full.findByType('video').props).toMatchObject({ streamUrl: privateMode ? url : url + '?delivery=s3', viewMode: 'cam2' });
  expect(seekTo).toHaveBeenLastCalledWith(121.5);
  expect(root.findAllByProps({ role: 'alert' })).toHaveLength(0);

  act(() => root.findByType('video').props.onPlaybackError());
  expect(root.findAllByType('video')).toHaveLength(0);
  expect(root.findByProps({ role: 'alert' }).children).toContain('Не удалось загрузить запись');
  act(() => root.findAllByType('article')[1].findByType('button').props.onClick());
  expect(root.findByType('video').props).toMatchObject({ streamUrl: '/next.m3u8', viewMode: 'multicam' });
  expect(root.findAllByProps({ role: 'alert' })).toHaveLength(0);
  expect(seekTo).toHaveBeenCalledTimes(privateMode ? 1 : 2);
});

it('после автоскрытия возвращает управление записью по движению мыши без смены камеры', () => {
  jest.useFakeTimers();
  try {
    mockParams.set('broadcast', 'final');
    client.setQueryData(['broadcasts', 'club', 'mat', undefined], [{
      id: 'final', title: 'Финал', startedAt: '2026-03-04T10:00:00Z',
      hlsUrl: '/recording.m3u8', recording: { status: 'ready' },
    }]);
    const root = render(<ArchiveView orgSlug="club" streamSlug="mat" />);
    const video = root.findByType('video');
    const controls = root.findByProps({ className: 'player-controls' });
    act(() => root.findByProps({ 'aria-label': 'На весь экран' }).props.onClick());
    act(() => { jest.advanceTimersByTime(1500); });
    expect(controls.props['data-visible']).toBe(false);
    act(() => root.findByProps({ 'data-player-full': true }).props.onPointerMove({ pointerType: 'mouse' }));
    expect(controls.props['data-visible']).toBe(true);
    expect(root.findByType('video')).toBe(video);
    expect(video.props.viewMode).toBe('multicam');
    act(() => root.findByProps({ 'aria-label': 'Пауза' }).props.onClick());
    act(() => { jest.advanceTimersByTime(1500); });
    expect(controls.props['data-visible']).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('вне эфира показывает архив этой трансляции, позволяет свернуть чат и сохранить ключ приглашения', () => {
  mockParams.set('key', 'test-key');
  client.setQueryData(['watch', 'club', 'mat', 'test-key'], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: false, streamIsPublic: false,
  });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
  expect(root.findByProps({ href: '/watch/club/mat/archive?key=test-key' })).toBeDefined();
  const chat = root.findByProps({ 'aria-label': 'Скрыть чат' });
  expect(chat.props['aria-expanded']).toBe(true);
  act(() => chat.props.onClick());
  expect(root.findByProps({ 'aria-label': 'Открыть чат' }).props['aria-expanded']).toBe(false);
  expect(root.findAllByType('video')).toHaveLength(0);
});

it('при ограниченном доступе не раскрывает архив, чат и закэшированный плеер', () => {
  client.setQueryData(['watch', 'club', 'mat', undefined], {
    slug: 'club', name: 'Клуб', isLive: true, streamIsPublic: false, accessDenied: true,
  });
  client.setQueryData(['stream', 'club', 'mat', undefined, false], { hlsUrl: '/unused.m3u8' });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
  expect(root.findByProps({ children: 'Трансляция закрыта' })).toBeDefined();
  expect(root.findAllByProps({ href: '/watch/club/mat/archive' })).toHaveLength(0);
  expect(root.findAllByType('aside')).toHaveLength(0);
  expect(root.findAllByType('video')).toHaveLength(0);
});

it('в открытом эфире показывает, переносит и убирает табло без замены плеера', async () => {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  const url = '/v1/public/orgs/club/streams/mat';
  let venueId: string | null = null;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true };
    if (path === url + '/stream') return {
      hlsUrl: '/live.m3u8', feedMode: 'single',
      ...(venueId && { scoreboard: [{ eventId: 'cup', venueId, quad: null }] }),
    };
    if (path.startsWith('/v1/public/events/cup/scoreboard/current')) return {
      items: [], serverTime: Date.now(), timingVenueIds: ['a', 'b'],
      timing: ['a', 'b'].map((id, i) => ({
        venueId: id, boutId: id, at: Date.now() - 10_000, overlay: true, delayMs: 8000, redScore: i + 1, blueScore: 0,
      })),
    };
    throw new Error(path);
  });
  const advance = async (ms: number) => {
    await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    await act(async () => { await jest.advanceTimersByTimeAsync(300); });
  };
  const scores = () => tree.root.findAll(node => node.props['aria-label']?.startsWith('Счёт на видео'))
    .map(node => node.props['aria-label']);
  try {
    act(() => {
      tree = create(<QueryClientProvider client={client}><WatchView orgSlug="club" streamSlug="mat" /></QueryClientProvider>, {
        createNodeMock: ({ type }) => type === 'video' ? {
          getQualityLevels: () => [], getVideoElement: () => null, getFrameTime: () => ({ mediaMs: Date.now() }),
        } : null,
      });
    });
    await advance(100);
    const video = tree.root.findByType('video');
    expect(scores()).toEqual([]);
    venueId = 'a';
    await advance(60_000);
    expect(scores()).toEqual(['Счёт на видео 1 : 0']);
    venueId = 'b';
    await advance(60_000);
    expect(scores()).toEqual(['Счёт на видео 2 : 0']);
    venueId = null;
    await advance(60_000);
    expect(scores()).toEqual([]);
    expect(tree.root.findByType('video')).toBe(video);
  } finally {
    environmentManager.setIsServer(() => true);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

it('по ссылке на второй поток открывает его камеру и оставляет один чат при смене ковра', () => {
  const venues = ['one', 'two'].map((id, i) => ({
    id, number: i + 1, hlsUrl: `/api/v1/public/orgs/club/streams/${id}/live/hls/master.m3u8`, quad: null,
  }));
  client.setQueryData(['watch', 'club', 'two', undefined], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true,
  });
  client.setQueryData(['stream', 'club', 'two', undefined, true], {
    hlsUrl: venues[1].hlsUrl, feedMode: 'single', replayEventId: 'cup',
  });
  client.setQueryData(['public-event', 'cup'], { id: 'cup', isLive: true, title: 'Кубок', venues });
  const root = render(<WatchView orgSlug="club" streamSlug="two" phone />);
  expect(root.findByProps({ href: '/events/cup/multiview' })).toBeDefined();
  const chat = root.findByProps({ eventId: 'cup', streamSlug: 'two' });
  expect(root.findByType('video').props.streamUrl).toBe(venues[1].hlsUrl);
  act(() => root.findByProps({ 'aria-label': 'Камера 1' }).props.onClick());
  expect(root.findByType('video').props.streamUrl).toBe(venues[0].hlsUrl);
  act(() => root.findByProps({ 'aria-label': 'Все ковры' }).props.onClick());
  expect(root.findAllByType('video')).toHaveLength(2);
  expect(root.findByProps({ eventId: 'cup', streamSlug: 'two' })).toBe(chat);
});

it('на прямой ссылке общего потока показывает весь кадр и увеличивает только выбранную четверть', () => {
  const hlsUrl = '/api/v1/public/orgs/club/streams/mat/live/hls/master.m3u8';
  const venues = [1, 2, 3, 4].map(number => ({ id: String(number), number, hlsUrl, quad: number }));
  client.setQueryData(['watch', 'club', 'mat', undefined], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true,
  });
  client.setQueryData(['stream', 'club', 'mat', undefined, true], {
    hlsUrl, feedMode: 'composite', replayEventId: 'cup',
  });
  client.setQueryData(['public-event', 'cup'], { id: 'cup', isLive: true, title: 'Кубок', venues });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
  const video = root.findByType('video');
  expect(root.findByProps({ href: '/events/cup/multiview' })).toBeDefined();
  expect(video.props.viewMode).toBe('multicam');
  act(() => root.findByProps({ 'aria-label': 'Камера 3' }).props.onClick());
  expect(root.findByType('video')).toBe(video);
  expect(video.props.viewMode).toBe('cam3');
  expect(root.findAllByProps({ 'aria-label': 'Позиция в эфире' })).toHaveLength(1);
});

it('позволяет выбрать турнир у общего канала и не присоединяет чужой чат или ленту', () => {
  client.setQueryData(['watch', 'club', 'mat', undefined], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true,
  });
  client.setQueryData(['stream', 'club', 'mat', undefined, true], {
    hlsUrl: '/live.m3u8', feedMode: 'single',
    tournaments: [{ id: 'one', title: 'Первый' }, { id: 'two', title: 'Второй' }],
  });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
  const picker = root.findByProps({ 'aria-label': 'Выбрать турнир' });
  expect(picker.findAllByType('option').map(o => o.children.join(''))).toEqual(['Выбрать турнир', 'Первый', 'Второй']);
  act(() => picker.props.onChange({ target: { value: 'two' } }));
  expect(mockPush).toHaveBeenCalledWith('/events/two/multiview');
  expect(root.findByType('aside').props.eventId).toBeUndefined();
  expect(root.findAllByProps({ 'aria-label': 'Записи схваток' })).toHaveLength(0);
});

it('на одном канале при смене турнира заменяет ссылки на записи и не смешивает две ленты', async () => {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  const url = '/v1/public/orgs/club/streams/mat';
  let eventId: string | undefined = 'first';
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true };
    if (path === url + '/stream') return { hlsUrl: '/live.m3u8', feedMode: 'single', replayEventId: eventId };
    for (const id of ['first', 'second']) {
      if (path.startsWith(`/v1/public/events/${id}/bouts?`)) return { items: [{
        id: 'bout-' + id, status: 'finished', venueNumber: 1, redLabel: id, redScore: 4, blueScore: 2,
        recording: { quad: null, hlsUrl: `/${id}.m3u8` },
      }], nextCursor: null };
    }
    throw new Error(path);
  });
  const tick = async (ms: number) => {
    for (const delay of [ms, 100, 100]) {
      await act(async () => { await jest.advanceTimersByTimeAsync(delay); });
    }
  };
  try {
    const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
    await tick(100);
    const live = root.findByType('video');
    const feed = () => root.findByProps({ 'aria-label': 'Записи схваток' });
    expect(root.findByProps({ href: '/events/first/multiview' })).toBeDefined();
    expect(feed().findByType('a').props.href).toContain('/events/first?boutId=bout-first');
    expect(feed().findAllByType('video')).toHaveLength(0);
    eventId = 'second';
    await tick(60_000);
    expect(root.findByType('video')).toBe(live);
    expect(live.props.volume).toBe(1);
    expect(root.findByProps({ href: '/events/second/multiview' })).toBeDefined();
    expect(feed().findByType('a').props.href).toContain('/events/second?boutId=bout-second');
    expect(JSON.stringify(tree.toJSON())).not.toContain('first');
    eventId = undefined;
    await tick(60_000);
    expect(root.findAllByProps({ href: '/events/second/multiview' })).toHaveLength(0);
    expect(root.findAllByProps({ 'aria-label': 'Записи схваток' })).toHaveLength(0);
  } finally {
    environmentManager.setIsServer(() => true);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

it('после завершения эфира скрывает закэшированный плеер и даёт ссылку на архив', async () => {
  const org = { slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true };
  const key = ['watch', 'club', 'mat', undefined];
  client.setQueryData(key, org);
  client.setQueryData(['stream', 'club', 'mat', undefined, true], {
    hlsUrl: '/live.m3u8', feedMode: 'single',
  });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" />);
  expect(root.findAllByType('video')).toHaveLength(1);
  await act(async () => {
    client.setQueryData(key, { ...org, isLive: false });
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  expect(root.findAllByType('video')).toHaveLength(0);
  expect(root.findByProps({ children: 'Нет активной трансляции' })).toBeDefined();
  expect(root.findByProps({ href: '/watch/club/mat/archive' })).toBeDefined();
});

it.each([
  <OrgOverview key="overview" orgSlug="club" />,
  <ArchiveView key="archive" orgSlug="club" streamSlug="mat" />,
])('использует общий каталог для %p', content => {
  const root = render(content);
  expect(root.findByType('main').props.className).toContain('liga-catalog');
});

it('не создаёт второй плеер при повороте, выборе камеры и открытии чата', () => {
  Object.assign(window, { innerWidth: 390, innerHeight: 844 });
  client.setQueryData(['watch', 'club', 'mat', undefined], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true,
  });
  client.setQueryData(['stream', 'club', 'mat', undefined, true], { hlsUrl: '/live.m3u8', feedMode: 'composite' });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" phone />);
  const player = root.findByType('video');
  expect(root.findAllByType('header')).toHaveLength(1);
  const controls = root.findByProps({ className: 'player-controls' });
  expect(controls.props['data-visible']).toBe(false);
  const stopPropagation = jest.fn();
  act(() => player.parent!.props.onClick({ detail: 1, stopPropagation }));
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  expect(controls.props['data-visible']).toBe(true);
  expect(player.props.viewMode).toBe('multicam');
  expect(root.findByProps({ 'aria-label': 'Камера 2' }).children.join('')).toBe('Камера 2');
  act(() => root.findByProps({ 'aria-label': 'Камера 2' }).props.onClick());
  expect(player.props.viewMode).toBe('cam2');
  act(() => root.findByProps({ 'aria-label': 'На весь экран' }).props.onClick());
  act(() => root.findByProps({ 'aria-label': 'Выйти из полноэкранного режима' }).props.onClick());
  expect(root.findAllByType('header')).toHaveLength(1);
  act(() => {
    Object.assign(window, { innerWidth: 844, innerHeight: 390 });
    window.dispatchEvent(new Event('resize'));
  });
  expect(root.findAllByType('header')).toHaveLength(0);
  act(() => root.findByProps({ 'aria-label': 'Открыть чат' }).props.onClick());
  expect(root.findByProps({ id: 'watch-chat' }).props['aria-hidden']).toBe(false);
  expect(root.findByType('video')).toBe(player);
  expect(player.props.viewMode).toBe('cam2');
  act(() => root.findByProps({ 'aria-label': 'Выйти из полноэкранного режима' }).props.onClick());
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(root.findAllByType('header')).toHaveLength(1);
  expect(root.findByType('video')).toBe(player);
});

it('двигает окно перемотки вместе с эфиром и убирает возврат к LIVE у прямого края', () => {
  client.setQueryData(['watch', 'club', 'mat', undefined], {
    slug: 'club', name: 'Клуб', streamTitle: 'Зал', isLive: true, streamIsPublic: true,
  });
  client.setQueryData(['stream', 'club', 'mat', undefined, true], { hlsUrl: '/live.m3u8', feedMode: 'single' });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" phone />);
  expect(root.findAllByProps({ 'aria-label': 'Камеры' })).toHaveLength(0);
  const player = root.findByType('video');
  const live = () => root.findAllByProps({ 'aria-label': 'Вернуться в эфир' });
  act(() => player.props.onTimeUpdate(440, 500, true, 400));
  expect(live()).toHaveLength(1);
  const range = root.findByProps({ 'aria-label': 'Позиция в эфире' });
  expect(range.props).toMatchObject({ min: 400, max: 500, value: 440, 'aria-valuetext': '0:40 из 1:40' });
  act(() => player.props.onTimeUpdate(503, 505, true, 405));
  expect(live()).toHaveLength(0);
  expect(range.props).toMatchObject({ min: 405, max: 505, value: 503, 'aria-valuetext': '1:38 из 1:40' });
  act(() => player.props.onTimeUpdate(503, 505, true, 505));
  expect(range.props.disabled).toBe(true);
});

it('открывает все публичные эфиры из обзора одним запросом в порядке Студии и не тянет сетку в архив', () => {
  const streams = Array.from({ length: 5 }, (_, i) => ({
    streamSlug: String(i + 1), streamName: 'Ковёр ' + (i + 1), isLive: true, hlsUrl: `/cam${i + 1}.m3u8`,
  }));
  client.setQueryData(['org-overview', 'club'], {
    orgName: 'Клуб', orgSlug: 'club', overviewLayout: { preset: 'lead', slugs: ['5', '2'] },
    streams: [...streams, { streamSlug: 'idle', isLive: false }],
  });
  const spy = jest.spyOn(api, 'get');
  try {
    const root = render(<OrgOverview orgSlug="club" />);
    expect(root.findAllByType('video')).toHaveLength(0);
    const toggle = () => root.findByProps({ 'aria-expanded': false }).props.onClick();
    act(toggle);
    expect(root.findAllByType('video').map(v => v.props.streamUrl)).toEqual([
      '/cam5.m3u8', '/cam2.m3u8', '/cam1.m3u8', '/cam3.m3u8', '/cam4.m3u8',
    ]);
    expect(spy).not.toHaveBeenCalled();
    act(() => tree.update(<QueryClientProvider client={client}><OrgOverview orgSlug="club" archiveMode /></QueryClientProvider>));
    expect(root.findAllByType('video')).toHaveLength(0);
  } finally { spy.mockRestore(); }
});
