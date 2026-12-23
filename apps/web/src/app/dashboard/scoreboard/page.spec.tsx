import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import StudioScoreboardPage from './page';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({ ArrowLeft: 'svg', ArrowSquareOut: 'svg', CaretDown: 'svg' }));

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
let tree: ReactTestRenderer;
let client: QueryClient;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
  get.mockReset();
  post.mockReset();
});

afterAll(() => jest.restoreAllMocks());

it('при включённом профиле оставляет управление турниром, а ввод счёта ведёт в пульт', async () => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'waiting', secretaryEnabled: true };
  get.mockImplementation(async (path) => path.endsWith('/cup')
    ? { ...event, venues: [{ id: 'mat', number: 1, bouts: [{ id: 'one', status: 'waiting' }] }] }
    : { items: [{ ...event, id: 'other' }], nextCursor: null });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary' })).toBeDefined();
  expect(tree.root.findAllByType('button').some(node => node.children.includes('Начать турнир'))).toBe(true);
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(tree.root.findAllByProps({ 'aria-label': 'Схватки ковра' })).toHaveLength(0);
});

it('показывает очередь только выбранного ковра и отправляет действие для выбранной пары', async () => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live' };
  const bout = { id: 'one', status: 'waiting', clipStatus: 'no_stream', redScore: 0, blueScore: 0, revision: 3 };
  get.mockImplementation(async path => path.endsWith('/cup') ? {
    ...event, venues: [
      { id: 'first', number: 1, bouts: [
        { ...bout, id: 'live', status: 'live' }, bout,
        { ...bout, id: 'past', status: 'finished', victoryMethod: 'walkover', winner: 'red' },
      ] },
      { id: 'second', number: 2, bouts: [{ ...bout, id: 'other' }] },
    ],
  } : { items: [event], nextCursor: null });
  post.mockResolvedValue({ ...bout, status: 'live' });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(tree.root.findByProps({ href: '/dashboard/events/cup' })).toBeDefined();
  const rows = () => tree.root.findByProps({ 'aria-label': 'Схватки ковра' }).findAllByType('button');
  expect(rows().map(row => row.props['aria-pressed'])).toEqual([true, false, false]);
  expect(rows()[2].findAllByType('span').some(span => span.children.includes(' · Неявка'))).toBe(true);
  const red = () => tree.root.findByProps({ 'aria-label': 'Счёт красного' });
  const blue = () => tree.root.findByProps({ 'aria-label': 'Счёт синего' });
  act(() => red().props.onChange({ target: { value: '-1' } }));
  expect(red().props['aria-invalid']).toBe(true);
  expect(blue().props['aria-invalid']).toBe(false);
  expect(tree.root.findByProps({ role: 'alert' }).props.id).toBe(red().props['aria-describedby']);
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  expect(post).not.toHaveBeenCalled();
  act(() => rows()[1].props.onClick());
  expect(red().props['aria-invalid']).toBe(false);
  expect(tree.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
  expect(rows().map(row => row.props['aria-pressed'])).toEqual([false, true, false]);
  expect(tree.root.findAllByType('select').some(select => select.props.value === 'one')).toBe(true);
  await act(async () => {
    tree.root.findAllByType('button').find(button => button.children.includes('Записать итог'))!.props.onClick();
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(post).toHaveBeenCalledWith('/v1/org/scoreboard/events/cup/bouts/one/actions', expect.objectContaining({ revision: 3 }));
  act(() => tree.root.findAllByType('button').find(button => button.children.includes('Ковёр 2'))!.props.onClick());
  expect(rows()).toHaveLength(1);
});

it('показывает действия ручного табло, когда Arena передала обоих участников', async () => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live' };
  const bout = {
    id: 'final', status: 'waiting', clipStatus: 'no_stream', redScore: 0, blueScore: 0, redLastName: 'Громов',
  };
  let ready = false;
  get.mockImplementation(async path => path.endsWith('/cup') ? {
    ...event, venues: [{ id: 'mat', number: 1, bouts: [
      ready ? { ...bout, blueLastName: 'Ветров', revision: 1 } : { ...bout, waitingForArena: true, revision: 0 },
    ] }],
  } : { items: [event], nextCursor: null });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  const buttons = () => tree.root.findAllByType('button').map(button => button.children[0]);
  expect(JSON.stringify(tree.toJSON())).toContain('Ждём состав пары из Arena');
  expect(buttons()).not.toContain('Начать схватку');
  expect(buttons()).not.toContain('Записать итог');

  ready = true;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['studio-scoreboard', 'cup'] });
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(JSON.stringify(tree.toJSON())).not.toContain('Ждём состав пары из Arena');
  expect(buttons()).toEqual(expect.arrayContaining(['Начать схватку', 'Записать итог']));
});

it('в завершённой схватке объясняет, почему запись обрывается', async () => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'finished' };
  const bout = { id: 'one', status: 'finished', clipStatus: 'partial', redScore: 5, blueScore: 2, revision: 3 };
  get.mockImplementation(async path => path.endsWith('/cup') ? {
    ...event, venues: [{ id: 'mat', number: 1, bouts: [bout] }],
  } : { items: [event], nextCursor: null });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(JSON.stringify(tree.toJSON())).toContain('В клипе только начало схватки до обрыва записи');
});

it.each([
  ['no_stream', 'привяжите трансляцию', 'no_stream', 'не была привязана'],
  ['offline', 'запустите эфир', 'offline', 'эфир ковра не шёл'],
  ['recording_off', 'запись выключена', 'recording_off', 'запись трансляции была выключена'],
  ['ready_to_start', 'запись включена', 'linked', 'Запись эфира привязана'],
  ['ready_to_start', 'запись включена', 'offline', 'эфир ковра не шёл'],
] as const)('показывает условия нарезки до старта (%s) и результат действия', async (before, hint, after, result) => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live' } as const;
  const bout: ApiSchemas['StudioBoutDto'] = {
    id: 'one', revision: 0, venueNumber: 1, redScore: 0, blueScore: 0, redLastName: null, blueLastName: null,
    status: 'waiting', startedAt: null, endedAt: null, canUndo: false, clipStatus: before,
  };
  const started = { ...bout, status: 'live', revision: 1, clipStatus: after };
  const url = '/v1/org/scoreboard/events';
  get.mockImplementation(async (path) => path === url ? { items: [event], nextCursor: null } : {
    ...event, venues: [{ id: 'mat', number: 1, bouts: [post.mock.calls.length ? started : bout] }],
  });
  post.mockResolvedValue(started);

  await act(async () => {
    tree = create(<QueryClientProvider client={client}><StudioScoreboardPage /></QueryClientProvider>);
  });
  // Два последовательных запроса — список турниров и табло выбранного турнира.
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  const messages = () => tree.root.findAllByProps({ role: 'status' }).map((node) => node.children.join('')).join(' ');
  expect(messages()).toContain(hint);
  const start = tree.root.findAllByType('button').find((button) => button.children[0] === 'Начать схватку')!;
  expect(tree.root.findByType('fieldset').props['aria-busy']).toBe(false);
  await act(async () => {
    start.props.onClick();
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(post).toHaveBeenCalledWith(`${url}/cup/bouts/one/actions`, { kind: 'start', revision: 0 });
  expect(messages()).toContain(result);
});

it('открывает указанный ручной ковёр в смешанном турнире и не даёт править UWW и секретаря', async () => {
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live', secretaryEnabled: true };
  const bout = { status: 'live', clipStatus: 'no_stream', blueScore: 0, revision: 1 };
  const venues = ['manual', 'uww', 'secretary', 'manual', 'legacy'].map((scoreSource, i) => ({
    id: 'v' + i, number: i + 1, scoreSource, bouts: [{ ...bout, id: 'b' + i, redScore: i }],
  }));
  get.mockImplementation(async url => url.endsWith('/cup') ? { ...event, venues } : { items: [event], nextCursor: null });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup', venueId: 'v3' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  const mats = tree.root.findByProps({ 'aria-label': 'Ковры' }).findAllByType('button');
  expect(mats.map(mat => mat.children[0])).toEqual(['Ковёр 1', 'Ковёр 4']);
  expect(tree.root.findByProps({ 'aria-label': 'Счёт красного' }).props.value).toBe('3');
  expect(tree.root.findByProps({ href: '/dashboard/events/cup?step=4' })).toBeDefined();
});

it('не заменяет поле при новой версии, сохраняет местный ввод до неё и отправляет одно действие', async () => {
  const bout = { id: 'one', status: 'live', clipStatus: 'linked', redScore: 4, blueScore: 2, revision: 3 };
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live',
    venues: [{ id: 'mat', number: 1, bouts: [bout] }] };
  get.mockImplementation(async url => url.endsWith('/cup') ? event : { items: [event], nextCursor: null });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  const red = () => tree.root.findByProps({ 'aria-label': 'Счёт красного' });
  const input = red();
  act(() => tree.root.findByProps({ 'aria-label': 'Красный · плюс один' }).props.onClick());
  expect(red().props.value).toBe('5');
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['studio-scoreboard', 'cup'] });
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(red().props.value).toBe('5');
  const next = { ...bout, redScore: 6, revision: 4 };
  post.mockImplementation(async () => {
    event.venues[0].bouts[0] = next;
    return next;
  });
  await act(async () => {
    const save = tree.root.findByType('form').props.onSubmit;
    save({ preventDefault: jest.fn() });
    save({ preventDefault: jest.fn() });
    await jest.advanceTimersByTimeAsync(20);
  });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/v1/org/scoreboard/events/cup/bouts/one/actions',
    { kind: 'score', redScore: 5, blueScore: 2, revision: 3 });
  expect(red()).toBe(input);
  expect(red().props.value).toBe('6');
});

it('не отправляет отложенный счёт после обрыва и ждёт свежую версию перед вводом', async () => {
  const bout = { id: 'one', status: 'live', clipStatus: 'linked', redScore: 4, blueScore: 2, revision: 3 };
  const event = { id: 'cup', title: 'Кубок', isPublished: true, status: 'live',
    venues: [{ id: 'mat', number: 1, bouts: [bout] }] };
  const events = new EventTarget();
  Object.assign(globalThis, { window: events });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let reconnect = false;
  get.mockImplementation(async url => {
    if (!url.endsWith('/cup')) return { items: [event], nextCursor: null };
    if (reconnect) await waiting;
    return event;
  });
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>
      <StudioScoreboardPage searchParams={{ eventId: 'cup' }} />
    </QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  const red = () => tree.root.findByProps({ 'aria-label': 'Счёт красного' });
  act(() => tree.root.findByProps({ 'aria-label': 'Красный · плюс один' }).props.onClick());
  act(() => { events.dispatchEvent(new Event('offline')); });
  expect(red().props.readOnly).toBe(true);
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  reconnect = true;
  await act(async () => {
    events.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(20);
  });
  expect(post).not.toHaveBeenCalled();
  expect(red().props.readOnly).toBe(true);
  await act(async () => {
    release();
    await jest.advanceTimersByTimeAsync(20);
  });
  expect(red().props.readOnly).toBe(false);
  expect(red().props.value).toBe('5');
  expect(post).not.toHaveBeenCalled();
});
