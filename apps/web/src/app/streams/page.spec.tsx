import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import StreamsPage from './page';

const mockHeaders = new Headers();
const mockCookies = new Map<string, { value: string }>();
jest.mock('next/headers', () => ({ headers: () => mockHeaders, cookies: () => mockCookies }));
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({ Play: 'svg', Broadcast: 'svg', VideoCamera: 'svg' }));
jest.mock('@/components/Header', () => ({ Header: () => <header /> }));
jest.mock('./StreamsCatalog', () => ({ StreamsCatalog: () => <section>Каталог организаций</section> }));

const mat = {
  orgName: 'Клуб', orgSlug: 'club', streamName: 'Ковёр 1', streamSlug: 'one', thumbnailUrl: '/api/frame.jpg',
};
const empty = { items: [], nextCursor: null };
const fetchMock = jest.spyOn(globalThis, 'fetch');
const get = jest.spyOn(api, 'get');
let client: QueryClient;
let tree: ReactTestRenderer;

beforeEach(() => {
  jest.useFakeTimers();
  mockHeaders.set('user-agent', 'iPhone');
  mockCookies.clear();
  client = new QueryClient();
  fetchMock.mockReset();
  get.mockReset();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => {
  fetchMock.mockRestore();
  get.mockRestore();
});

async function render(initial?: ApiSchemas['LiveStreamPageDto']) {
  fetchMock.mockResolvedValueOnce(initial ? Response.json(initial) : new Response(null, { status: 503 }));
  const page = await StreamsPage();
  await act(async () => { tree = create(<QueryClientProvider client={client}>{page}</QueryClientProvider>); });
  return tree.root;
}

it.each(['Desktop', 'iPad Mobile'])('сохраняет каталог организаций на %s', async agent => {
  mockHeaders.set('user-agent', agent);
  const root = await render();
  expect(root.findByType('section').children).toContain('Каталог организаций');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

it('передаёт только access cookie и сохраняет порядок подписок с первой отрисовки', async () => {
  mockCookies.set('access_token', { value: 'viewer' });
  mockCookies.set('refresh_token', { value: 'unused' });
  const root = await render({ items: [{ ...mat, streamSlug: 'two' }, mat], nextCursor: null });
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/v1\/public\/streams\/live$/),
    expect.objectContaining({ cache: 'no-store', headers: { Cookie: 'access_token=viewer' } }));
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/watch/club/two', '/watch/club/one']);
});

it('сразу открывает каждый стрим по своей ссылке и сохраняет карточку при ошибке превью', async () => {
  const root = await render({ items: [mat, { ...mat, streamSlug: 'two', streamName: 'Ковёр 2' }], nextCursor: null });
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/v1\/public\/streams\/live$/),
    expect.objectContaining({ cache: 'no-store', headers: undefined }));
  expect(get).not.toHaveBeenCalled();
  expect(root.findByType('header')).toBeDefined();
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/watch/club/one', '/watch/club/two']);
  expect(root.findAllByType('strong').map(node => node.children[0])).toEqual(['Ковёр 1', 'Ковёр 2']);
  const first = root.findAllByType('li')[0];
  expect(first.findByType('img').props.src).toBe(mat.thumbnailUrl);
  act(() => first.findByType('img').props.onError());
  expect(first.findAllByType('img')).toHaveLength(0);
  expect(first.findByType('a').props.href).toBe('/watch/club/one');
  get.mockResolvedValueOnce({ items: [mat], nextCursor: null });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(15_000);
    await client.invalidateQueries({ queryKey: ['public-live-streams'] });
    await jest.advanceTimersByTimeAsync(5);
  });
  expect(first.findByType('img').props.src).toBe(mat.thumbnailUrl);
});

it('при смене эфиров обновляет пустой экран и список без диалога', async () => {
  client.setQueryData(['global-archive'], []);
  const root = await render(empty);
  expect(root.findAllByType('dialog')).toHaveLength(0);
  expect(root.findAllByType('button')).toHaveLength(0);
  expect(root.findByProps({ role: 'status' }).findByType('h2').children).toContain('Сейчас эфиров нет');
  get.mockResolvedValueOnce({ items: [mat], nextCursor: null }).mockResolvedValueOnce(empty);
  for (const count of [1, 0]) {
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['public-live-streams'] });
      await jest.advanceTimersByTimeAsync(5);
    });
    expect(root.findAllByType('li')).toHaveLength(count);
    expect(root.findByType('header')).toBeDefined();
  }
});

it('запрашивает продолжение по курсору, у старого стрима без slug ведёт к организации', async () => {
  const root = await render({ items: [mat], nextCursor: 'next/+' });
  get.mockResolvedValueOnce({
    items: [{ ...mat, streamName: '', streamSlug: '', thumbnailUrl: null }], nextCursor: null,
  });
  await act(async () => {
    root.findByProps({ children: 'Ещё трансляции' }).props.onClick();
    await jest.advanceTimersByTimeAsync(5);
  });
  expect(get).toHaveBeenCalledWith('/v1/public/streams/live?cursor=next%2F%2B',
    expect.objectContaining({ signal: expect.anything() }));
  expect(root.findAllByType('a').map(link => link.props.href)).toEqual(['/watch/club/one', '/watch/club']);
  expect(root.findAllByType('button').some(b => b.children.includes('Ещё трансляции'))).toBe(false);
});

it('при сбое сервера показывает загрузку, ошибку и повтор вместо пустого списка', async () => {
  get.mockRejectedValue(new Error('offline'));
  const root = await render();
  expect(root.findByProps({ role: 'status' }).findByProps({ className: 'sr-only' }).children).toContain('Загружаем эфиры…');
  await act(async () => { await jest.advanceTimersByTimeAsync(1100); });
  expect(root.findByProps({ role: 'alert' }).children).toContain('Не удалось загрузить эфиры');
  get.mockResolvedValueOnce({ items: [mat], nextCursor: null });
  await act(async () => {
    root.findByType('button').props.onClick();
    await jest.advanceTimersByTimeAsync(5);
  });
  expect(root.findByType('a').props.href).toBe('/watch/club/one');
});
