import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import StudioEventsPage from './page';
import StudioEventPage from './[eventId]/page';

jest.mock('next/link', () => 'a');
jest.mock('next/dynamic', () => () => 'studio-map');
jest.mock('@/components/DashboardLayout', () => ({ DashboardLayout: 'main' }));
const mockRouter = { push: jest.fn(), replace: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const path = '/v1/org/events';
const draft = {
  id: 'cup', title: '', sport: '', datesPending: true, startsOn: '1970-01-01', endsOn: '1970-01-01',
  level: '', timeZone: null, city: null, address: null, lat: null, lng: null, regionCode: null,
  posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null, venues: [], bouts: [],
} satisfies ApiSchemas['StudioTournamentDto'];
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const patch = jest.spyOn(api, 'patch');
const confirm = jest.fn();
let tree: ReactTestRenderer;
let client: QueryClient;
let event: ApiSchemas['StudioTournamentDto'];
let enabled: boolean;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Object.assign(globalThis, { window: { confirm } });
  client = new QueryClient();
  event = draft;
  enabled = false;
  get.mockImplementation(async url => {
    if (url === path) return { items: [event], nextCursor: null };
    if (url === path + '/cup') return event;
    if (url === path + '/assistant/status') return { enabled };
    if (url === '/v1/org/streams') return [];
    throw new Error(url);
  });
  post.mockReset().mockResolvedValue({ id: 'cup' });
  patch.mockReset().mockResolvedValue({ id: 'cup' });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

const button = (label: string) => tree.root.findAllByType('button').find(b => b.children.join('') === label)!;
const field = (name: string) => tree.root.findByProps({ name });
const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(20); });
const text = () => JSON.stringify(tree.toJSON());
async function render(eventId?: string) {
  act(() => {
    tree = create(<QueryClientProvider client={client}>
      {eventId ? <StudioEventPage params={{ eventId }} searchParams={{}} /> : <StudioEventsPage />}
    </QueryClientProvider>);
  });
  await advance();
  await advance();
}

const prompt = 'Кубок Омска по борьбе, 2 ковра';
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
function describeTournament() {
  act(() => tree.root.findByType('details').props.onToggle({ currentTarget: { open: true } }));
  act(() => field('prompt').props.onChange({ target: { value: ' ' + prompt + ' ' } }));
}
function submit() {
  tree.root.findByProps({ 'aria-label': 'Помощник DeepSeek' }).props.onSubmit({ preventDefault: jest.fn() });
}

it('создаёт пустой черновик только по нажатию и сразу открывает событие', async () => {
  await render();
  expect(post).not.toHaveBeenCalled();
  expect(text()).toContain('Турнир без названия');
  expect(text()).not.toContain('1970');
  expect(text()).not.toContain('DeepSeek');
  const createDraft = button('Создать турнир').props.onClick;
  act(() => { createDraft(); createDraft(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/drafts');
  expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/events/cup?step=1');
});

it('по старой ссылке открывает ручное создание без запросов на запись', async () => {
  await render('new');
  expect(button('Сохранить черновик')).toBeDefined();
  expect(post).not.toHaveBeenCalled();
});

it('сохраняет вручную только название и ведёт на шаг ковров без публикации', async () => {
  await render('cup');
  const data = new FormData();
  data.set('title', ' Кубок ');
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    const form = tree.root.findByProps({ 'aria-label': 'Данные турнира' });
    act(() => form.props.onChange());
    await act(async () => { await form.props.onSubmit({ preventDefault: jest.fn() }); });
    await advance();
    expect(patch).toHaveBeenCalledWith(path + '/cup', expect.objectContaining({
      title: 'Кубок', startsOn: null, endsOn: null, sport: null, level: null, lat: null, lng: null,
    }));
    expect(button('Добавить ковёр')).toBeDefined();
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  } finally {
    formData.mockRestore();
  }
});

it('создаёт по описанию, показывает ошибку без потери текста и исключает повторную отправку', async () => {
  enabled = true;
  await render();
  expect(text()).toContain('персональные данные');
  expect(field('prompt').props.maxLength).toBe(2000);
  post.mockRejectedValueOnce(new Error('Помощник недоступен'));
  describeTournament();
  act(() => { submit(); submit(); });
  expect(button('Создать турнир').props.disabled).toBe(true);
  await advance();
  expect(text()).toContain('Помощник недоступен');
  expect(field('prompt').props.value.trim()).toBe(prompt);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/assistant', { prompt, timeZone });
  expect(mockRouter.push).not.toHaveBeenCalled();
  act(submit);
  await advance();
  expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/events/cup?step=1');
});

it('открывает пустую форму, защищает правки и перечитывает текущий черновик после помощника', async () => {
  enabled = true;
  await render('cup');
  expect(field('startsOn').props.defaultValue).toBe('');
  expect(tree.root.findAllByProps({ name: 'endsOn' })).toHaveLength(0);
  expect(field('level').props.defaultValue).toBe('');
  expect(text()).toContain('Турнир без названия');
  describeTournament();
  act(() => tree.root.findByProps({ 'aria-label': 'Данные турнира' }).props.onChange());
  confirm.mockReturnValueOnce(false);
  act(submit);
  expect(confirm).toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  confirm.mockReturnValueOnce(true);
  event = { ...draft, title: 'Кубок Омска', city: 'Омск', timeZone: 'Asia/Omsk', sport: 'Борьба',
    datesPending: false, startsOn: '2027-01-05', endsOn: '2027-01-05', plannedStartTime: '14:00',
    assistantMessages: [{ role: 'user', content: prompt }, { role: 'assistant', content: 'Какой адрес площадки?' }],
    venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  act(submit);
  await advance();
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/assistant', { prompt, timeZone, eventId: 'cup' });
  expect(field('title').props.defaultValue).toBe('Кубок Омска');
  expect(field('city').props.value).toBe('Омск');
  expect(field('timeZone').props.value).toBe('Asia/Omsk');
  expect(field('startsOn').props.defaultValue).toBe('2027-01-05');
  expect(field('plannedStartTime').props.defaultValue).toBe('14:00');
  expect(tree.root.findByType('details').props.open).toBe(true);
  expect(text()).toContain('Какой адрес площадки?');
  expect(text()).toContain('Ваш ответ или уточнение');
  act(() => field('prompt').props.onChange({ target: { value: 'Стадион' } }));
  post.mockRejectedValueOnce(new Error('Ошибка отправки'));
  act(submit);
  await advance();
  expect(post).toHaveBeenLastCalledWith(path + '/assistant', { prompt: 'Стадион', timeZone, eventId: 'cup' });
  expect(field('prompt').props.value).toBe('Стадион');
  expect(text()).toContain('Какой адрес площадки?');
});

it('после сбоя чтения обновлённого черновика повторяет только загрузку', async () => {
  enabled = true;
  await render('cup');
  describeTournament();
  get.mockRejectedValueOnce(new Error('Ошибка загрузки'));
  act(submit);
  await advance();
  expect(text()).toContain('Не удалось загрузить турнир');
  expect(tree.root.findAllByProps({ name: 'title' })).toHaveLength(0);
  event = { ...draft, title: 'Кубок Омска' };
  act(() => button('Повторить').props.onClick());
  await advance();
  expect(field('title').props.defaultValue).toBe('Кубок Омска');
  expect(post).toHaveBeenCalledTimes(1);
});

it('защищает правки партнёра от замены формы', async () => {
  enabled = true;
  await render('cup');
  describeTournament();
  act(() => tree.root.findByProps({ 'aria-label': 'Партнёр турнира' }).props.onChange());
  confirm.mockReturnValueOnce(false);
  act(submit);
  expect(confirm).toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('скрывает помощника у опубликованного турнира', async () => {
  enabled = true;
  event = { ...draft, publishedAt: '2026-12-15T10:00:00Z' };
  await render('cup');
  act(() => button('1. Событие').props.onClick());
  expect(text()).not.toContain('DeepSeek');
  expect(get).not.toHaveBeenCalledWith(path + '/assistant/status');
});

it('из готового черновика ведёт к отдельному действию публикации', async () => {
  event = { ...draft, title: 'Кубок', secretaryEnabled: true,
    venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }] };
  await render('cup');
  act(() => button('1. Событие').props.onClick());
  act(() => button('К публикации').props.onClick());
  expect(button('Опубликовать премьеру').props.disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
});
