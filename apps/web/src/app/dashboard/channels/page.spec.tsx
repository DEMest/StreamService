import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import StreamDetailPage from '../streams/[id]/page';
import ChannelsPage from './page';

jest.mock('@/components/dashboard/StreamStats', () => ({ StreamStats: 'section' }));
jest.mock('@/components/dashboard/StreamAccessControl', () => ({ StreamAccessControl: 'section' }));
jest.mock('@/components/ImageCropModal', () => ({ ImageCropModal: 'section' }));
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'alpha' }) }));
jest.mock('@phosphor-icons/react', () => ({
  CaretDown: 'svg', Check: 'svg', Broadcast: 'svg', Gear: 'svg', Archive: 'svg', Copy: 'svg', Eye: 'svg', EyeSlash: 'svg',
  ArrowsClockwise: 'svg', DownloadSimple: 'svg', Trash: 'svg', VideoCamera: 'svg', CaretLeft: 'svg',
  ArrowRight: 'svg', ImageSquare: 'svg', Upload: 'svg', LockSimple: 'svg',
}));

const stream = {
  id: 'alpha', name: 'Ковёр №1', slug: 'camera', orgSlug: 'club', orgName: 'Клуб',
  isPublic: false, isLive: true, recordingEnabled: true,
};
const account = { role: 'account', account: { id: 'person' } };
const owner = { role: 'org_admin', orgId: 'club' };
const detail = {
  ...stream, ingest: { host: null, srtPort: 9999, rtmpPort: 1935 }, previewImagePath: 'image',
  currentBroadcastId: 'session', pausedAt: null, latestRecordedBroadcastId: null,
  previewKey: 'viewer', feedMode: 'single', recordingMode: 'manual', delegated: true,
};
const broadcasts = [{
  id: 'archive', title: 'Запись матча', startedAt: '2026-01-01',
  recording: { status: 'ready', fileSize: 27_327_520 },
}];
let client: QueryClient;
let tree: ReactTestRenderer;

function render(Page: typeof ChannelsPage) {
  act(() => { tree = create(<QueryClientProvider client={client}><Page /></QueryClientProvider>); });
}

beforeEach(() => {
  Object.defineProperty(global, 'window', {
    configurable: true, value: Object.assign(new EventTarget(), {
      location: { hostname: 'example.test', origin: 'https://example.test' },
    }),
  });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['me'], account);
  jest.spyOn(api, 'get').mockRejectedValue(new Error('Нет доступа'));
});

afterEach(() => {
  act(() => tree?.unmount());
  client.clear();
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(global, 'window');
});

it('фильтрует каналы одноимённых организаций по слагу', () => {
  client.setQueryData(['delegated-streams', 'person'], [stream, { ...stream, id: 'other', name: 'Резерв', orgSlug: 'other' }]);
  render(ChannelsPage);
  act(() => tree.root.findByProps({ 'aria-label': 'Организация' }).props.onChange({ target: { value: 'other' } }));
  expect(JSON.stringify(tree.toJSON())).toContain('Резерв');
  expect(JSON.stringify(tree.toJSON())).not.toContain(stream.name);
});

it('показывает в списке только каналы активного профиля и ссылку на управление', () => {
  client.setQueryData(['delegated-streams', 'person'], [stream]);
  client.setQueryData(['delegated-streams', 'other'], [{ ...stream, name: 'Чужой канал' }]);
  render(ChannelsPage);
  const link = tree.root.findByProps({ href: '/dashboard/streams/alpha' });
  expect(link.props.prefetch).toBe(false);
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Ковёр №1');
  expect(text).toContain('Клуб');
  expect(text).toContain('В эфире');
  expect(text).not.toContain('Чужой канал');
  expect(api.get).not.toHaveBeenCalled();
});

it('объясняет отсутствие доступа, если каналы не назначены', () => {
  client.setQueryData(['delegated-streams', 'person'], []);
  render(ChannelsPage);
  expect(JSON.stringify(tree.toJSON())).toContain('пока не открыли доступ');
  expect(tree.root.findAllByType('a')).toHaveLength(0);
});

it('исполнитель видит ключ по кнопке и может скачать запись, но удалить её может только владелец', () => {
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, false], detail);
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, true], { ...detail, ingestKey: 'new-ingest-key' });
  client.setQueryData(['org-stream-broadcasts', 'alpha', 'person', true], broadcasts);
  render(StreamDetailPage);
  expect(tree.root.findByProps({ href: '/dashboard/channels' })).toBeDefined();
  expect(tree.root.findByProps({ href: '/api/v1/org/broadcasts/archive/recording/download' })).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).toContain('27 МБ');
  expect(tree.root.findAllByProps({ type: 'checkbox' })).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).not.toMatch(/Удалить|new-ingest-key/);
  const show = tree.root.findAllByType('button').find(button => button.children.includes(' Показать'));
  act(() => show!.props.onClick());
  expect(JSON.stringify(tree.toJSON())).toContain('new-ingest-key');
  expect(api.get).not.toHaveBeenCalled();
});

it('владелец сохраняет управление архивом и чатом', () => {
  client.setQueryData(['me'], owner);
  client.setQueryData(['org-stream-detail', 'alpha', 'club', false, false], { ...detail, delegated: false });
  client.setQueryData(['org-stream-broadcasts', 'alpha', 'club', false], broadcasts);
  render(StreamDetailPage);
  expect(tree.root.findByProps({ href: '/dashboard' })).toBeDefined();
  expect(tree.root.findByProps({ 'aria-label': 'Выбрать запись «Запись матча»' })).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).toContain('Удалить все сообщения чата');
});

it('при смене профиля закрывает ключ и не запрашивает архив без доступа к каналу', async () => {
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, false], detail);
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, true], { ...detail, ingestKey: 'previous-key' });
  client.setQueryData(['org-stream-broadcasts', 'alpha', 'person', true], broadcasts);
  render(StreamDetailPage);
  const show = tree.root.findAllByType('button').find(button => button.children.includes(' Показать'));
  act(() => show!.props.onClick());
  expect(JSON.stringify(tree.toJSON())).toContain('previous-key');
  await act(async () => {
    client.setQueryData(['me'], { ...account, account: { id: 'stranger' } });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(JSON.stringify(tree.toJSON())).not.toMatch(/previous-key|Запись матча/);
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith('/v1/org/streams/alpha', expect.anything());
});

it('сразу блокирует управление записью при потере связи и сверяет эфир до разблокировки', async () => {
  const patch = jest.spyOn(api, 'patch');
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, false], detail);
  client.setQueryData(['org-stream-broadcasts', 'alpha', 'person', true], broadcasts);
  jest.mocked(api.get).mockResolvedValue({ ...detail, isLive: false, pausedAt: '2026-07-03T10:00:00.000Z' });
  render(StreamDetailPage);
  const toggle = () => tree.root.findByProps({ className: 'studio-record-toggle' });
  expect(toggle().children).toContain('Остановить запись');
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(toggle().props['aria-disabled']).toBe(true);
  await act(async () => {
    await toggle().props.onClick();
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(toggle().props['aria-disabled']).toBe(false);
  expect(toggle().children).toContain('Завершить запись');
  expect(patch).not.toHaveBeenCalled();
});

it('передаёт подтверждённую паузу и сразу показывает возобновившийся эфир после конфликта', async () => {
  const pausedAt = '2026-07-03T10:00:00.000Z';
  const patch = jest.spyOn(api, 'patch').mockRejectedValue(new ApiRequestError(409, 'CONFLICT', 'Эфир изменился'));
  Object.assign(window, { confirm: jest.fn().mockReturnValue(true) });
  client.setQueryData(['org-stream-detail', 'alpha', 'person', true, false], { ...detail, isLive: false, pausedAt });
  client.setQueryData(['org-stream-broadcasts', 'alpha', 'person', true], broadcasts);
  jest.mocked(api.get).mockResolvedValue(detail);
  render(StreamDetailPage);
  const toggle = () => tree.root.findByProps({ className: 'studio-record-toggle' });
  expect(toggle().children).toContain('Завершить запись');
  await act(async () => {
    await toggle().props.onClick();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenCalledWith('/v1/org/streams/alpha/recording', {
    enabled: false, expected: { broadcastId: 'session', pausedAt },
  });
  expect(api.get).toHaveBeenCalledWith('/v1/org/streams/alpha', expect.anything());
  expect(toggle().children).toContain('Остановить запись');
  expect(JSON.stringify(tree.toJSON())).toContain('Состояние эфира изменилось');
});

describe('архив открытого канала', () => {
  const channel = ['org-stream-detail', 'alpha', 'person', true, false];
  const archive = ['org-stream-broadcasts', 'alpha', 'person', true];
  const final = { ...detail, isLive: false, currentBroadcastId: null, recordingEnabled: false };
  const session = { ...broadcasts[0], id: 'session' };
  const processing = { ...session, recording: { status: 'processing' } };
  const path = '/v1/org/streams/alpha/broadcasts';
  const requests = () => jest.mocked(api.get).mock.calls.filter(([url]) => url === path).length;
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(environmentManager, 'isServer').mockReturnValue(false);
  });

  it('показывает короткую автозапись, даже если между опросами канал успел вернуться в исходное состояние', async () => {
    const idle = { ...final, recordingMode: 'auto' };
    client.setQueryData(channel, idle);
    client.setQueryData(archive, []);
    jest.mocked(api.get).mockImplementation(async url => url === path ? [session] : {
      ...idle, latestRecordedBroadcastId: session.id,
    });
    render(StreamDetailPage);
    await advance(10_100);
    await advance(1); // React Query уведомляет о результате запроса из эффекта на следующем тике.
    expect(tree.root.findByProps({ href: '/api/v1/org/broadcasts/session/recording/download' })).toBeDefined();
    await advance(30_000);
    expect(requests()).toBe(1);
  });

  it('после автоматического завершения дожидается создания записи и прекращает опрос, когда можно скачать', async () => {
    client.setQueryData(channel, { ...detail, recordingMode: 'auto' });
    client.setQueryData(archive, []);
    const recorded = { ...final, latestRecordedBroadcastId: session.id };
    const replies = [[processing], [session]];
    jest.mocked(api.get).mockResolvedValueOnce(final).mockImplementation(async url => url === path ? replies.shift() : recorded);
    render(StreamDetailPage);
    expect(requests()).toBe(0);
    await advance(10_100);
    expect(requests()).toBe(0);
    await advance(10_100);
    expect(requests()).toBe(1);
    await advance(1);
    expect(JSON.stringify(tree.toJSON())).toContain('Обрабатывается');
    await advance(5_100);
    expect(tree.root.findByProps({ href: '/api/v1/org/broadcasts/session/recording/download' })).toBeDefined();
    await advance(30_000);
    expect(requests()).toBe(2);
  });

  it('обновляет уже обрабатываемую запись до ошибки и останавливается', async () => {
    client.setQueryData(channel, final);
    client.setQueryData(archive, [processing]);
    jest.mocked(api.get).mockImplementation(async url => url === path ? [{ ...session, recording: { status: 'failed' } }] : final);
    render(StreamDetailPage);
    await advance(5_100);
    expect(JSON.stringify(tree.toJSON())).toContain('Не удалось обработать запись');
    await advance(30_000);
    expect(requests()).toBe(1);
  });

  it('не опрашивает архив бесконечно после эфира без записи', async () => {
    client.setQueryData(channel, { ...detail, recordingEnabled: false });
    client.setQueryData(archive, []);
    jest.mocked(api.get).mockImplementation(async url => url === path ? [] : final);
    render(StreamDetailPage);
    await advance(10_100);
    await advance(30_000);
    await advance(60_000);
    expect(requests()).toBe(0);
  });
});
