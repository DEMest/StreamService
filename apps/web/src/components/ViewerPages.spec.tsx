import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrgOverview } from './OrgOverview';
import { ArchiveView } from './ArchiveView';
import { WatchView } from './WatchView';

const mockParams = new URLSearchParams();
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useSearchParams: () => mockParams, useRouter: () => ({}) }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));
jest.mock('./Header', () => ({ Header: 'header' }));
jest.mock('@/app/events/TournamentNavigation', () => ({ TournamentNavigation: 'nav' }));
jest.mock('./FeedbackButton', () => ({ FeedbackButton: () => null }));
jest.mock('./AdBanner', () => ({ AdBanner: () => null }));
jest.mock('./OrgCanvasPlayer', () => ({ OrgCanvasPlayer: 'video' }));
jest.mock('./Chat', () => ({ Chat: 'aside' }));
jest.mock('./MatPlayer', () => 'video');
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: (phone: boolean) => !phone }));
jest.mock('@/hooks/useQoeBeacon', () => ({ useQoeBeacon: () => ({}) }));

let client: QueryClient;
let tree: ReactTestRenderer;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['me'], null);
  mockParams.delete('key');
  mockParams.delete('broadcast');
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 800 }),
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
  <OrgOverview key="overview" orgSlug="club" phone />,
  <ArchiveView key="archive" orgSlug="club" streamSlug="mat" phone />,
])('сразу отдаёт мобильный экран для %p', content => {
  const root = render(content);
  expect(root.findByType('main').props.className).not.toContain('liga-catalog');
});

it('для телефона включает нижние вкладки уже при первом рендере без данных браузера', () => {
  Object.assign(window, { innerWidth: 390, innerHeight: 844 });
  const root = render(<WatchView orgSlug="club" streamSlug="mat" phone />);
  expect(root.findAllByType('nav')).toHaveLength(1);
  expect(root.findAllByType('header')).toHaveLength(0);
});
