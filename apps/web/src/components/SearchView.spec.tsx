import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { SearchView } from './SearchView';

const mockRouter = { replace: jest.fn() };
const replaceState = jest.fn();
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => mockRouter }));
jest.mock('./Header', () => ({ Header: () => null }));
jest.mock('./Footer', () => ({ Footer: () => null }));
jest.mock('./catalog/useCatalog', () => ({ useCatalogDesktop: (phone: boolean) => !phone }));
jest.mock('framer-motion', () => ({ motion: new Proxy({}, { get: (_, tag) => tag }) }));
jest.mock('@phosphor-icons/react', () => ({ MagnifyingGlass: 'svg', CalendarBlank: 'svg', Buildings: 'svg',
  FilmSlate: 'svg', Broadcast: 'svg', Play: 'svg', VideoCamera: 'svg' }));

const get = jest.spyOn(api, 'get');
let tree: ReactTestRenderer;
let client: QueryClient;
beforeEach(() => {
  jest.useFakeTimers();
  get.mockReset();
  replaceState.mockClear();
  mockRouter.replace.mockClear();
  Object.assign(globalThis, { window: { history: { replaceState } } });
  client = new QueryClient();
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function search(phone = false) {
  act(() => { tree = create(<QueryClientProvider client={client}><SearchView phone={phone} /></QueryClientProvider>); });
  const input = tree.root.findByType('input');
  act(() => input.props.onChange({ target: { value: 'Orl' } }));
  act(() => input.props.onChange({ target: { value: 'Orlov' } }));
  await act(async () => { await jest.advanceTimersByTimeAsync(299); });
  expect(get).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
}

it('связывает результаты общего поиска с каталогом и сохраняет старые разделы', async () => {
  get.mockResolvedValueOnce({
    query: 'Orlov', organizations: [{ orgSlug: 'club', orgName: 'Клуб', liveCount: 0 }], streams: [], broadcasts: [],
    catalogUnavailable: true,
    athletes: [{ id: 'one', firstName: 'Иван', lastName: 'Орлов', disciplines: [], sports: [], weightClasses: [] }],
    events: [{ id: 'cup', title: 'Кубок', datesPending: true, sport: 'Борьба', catalog: { marker: 'upcoming', disciplines: [] } }],
  });
  await search();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/v1/public/search?q=Orlov&catalog=world', expect.objectContaining({ signal: expect.anything() }));
  expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual([
    '/athletes?q=Orlov', '/athletes/one', '/events?q=Orlov', '/events/cup', '/watch/club',
  ]);
  expect(JSON.stringify(tree.toJSON())).toContain('Часть международных данных');
});

it('на телефоне оставляет прежний запрос и подсказку', async () => {
  get.mockResolvedValueOnce({ organizations: [{ orgSlug: 'club', orgName: 'Клуб' }], streams: [], broadcasts: [] });
  await search(true);
  expect(mockRouter.replace).toHaveBeenCalledWith('/search?q=Orlov', { scroll: false });
  expect(replaceState).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledWith('/v1/public/search?q=Orlov', expect.anything());
  expect(tree.root.findByType('input').props.placeholder).toBe('Организация, трансляция или матч');
  expect(tree.root.findByType('a').props.href).toBe('/watch/club');
});

it('открывает найденную запись по id и не предлагает воспроизвести прошедший эфир без видео', async () => {
  const match = {
    orgSlug: 'club', orgName: 'Клуб', streamName: 'Ковёр', streamSlug: 'mat',
    startedAt: '2026-03-04T10:00:00Z', title: 'Кубок', hasPreview: true, recording: { status: 'ready' },
  };
  get.mockResolvedValueOnce({
    query: 'Orlov', organizations: [], streams: [{ ...match, streamSlug: '', isLive: false }],
    broadcasts: [
      { ...match, id: 'one' }, { ...match, id: 'two', streamSlug: '' },
      { ...match, id: 'three', recording: null }, { ...match, id: 'four', recording: { status: 'processing' } },
    ],
  });
  await search();
  const links = tree.root.findAllByType('a').map(link => link.props.href);
  expect(links).toEqual([
    '/watch/club', '/watch/club/mat/archive?broadcast=one', '/watch/club/archive?broadcast=two',
    '/watch/club/mat/archive', '/watch/club/mat/archive',
  ]);
  expect(tree.root.findAllByProps({ className: 'catalog-play' })).toHaveLength(2);
  expect(JSON.stringify(tree.toJSON())).toContain('Записи нет');
  expect(JSON.stringify(tree.toJSON())).toContain('Запись готовится');
});

it('без сети не показывает пустой результат до ответа сервера', async () => {
  onlineManager.setOnline(false);
  try {
    await search();
    expect(get).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/search?q=Orlov');
    expect(tree.root.findByProps({ role: 'status' }).children).toContain('Ждём подключения к сети…');
    expect(JSON.stringify(tree.toJSON())).not.toContain('ничего не нашлось');
  } finally {
    client.clear();
    onlineManager.setOnline(true);
  }
});
