import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import type { Access, Board, Bout, Venue } from '@/components/dashboard/secretary/secretary';
import { PluginContext } from '@/components/dashboard/assistant/StudioPluginTools';
import SecretaryPage from './page';

jest.mock('next/link', () => 'a');

let tree: ReactTestRenderer;
let client: QueryClient;
let board: Board;
let access: Access;
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const put = jest.spyOn(api, 'put');
const confirm = jest.fn();
const stored = new Map<string, string>();
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const path = '/v1/secretary/events/cup';
const bouts = `${path}/venues/v3/bouts`;
const actions = `${bouts}/b3/actions`;

function mat(number: number, patch: Partial<Bout> = {}): Venue {
  return {
    id: 'v' + number, number, name: null, assignmentVersion: number, video: 'none', canWrite: true,
    bouts: [{
      id: 'b' + number, sequence: 14, weightClass: '75 кг', redLastName: 'Иванов', blueLastName: 'Михайлов',
      status: 'live', startedAt: '2026-12-15T10:00:00Z', endedAt: null, venueNumber: number, venueId: 'v' + number,
      redScore: 3, blueScore: 1, revision: 7, redWarnings: 0, blueWarnings: 0, leader: 'red',
      winner: null, victoryMethod: null, canUndo: true, undoLabel: 'Красный +1', ...patch,
    }],
  };
}

function quick(patch: Partial<Bout> = {}): Bout {
  return mat(3, {
    quickStart: true, redLastName: null, blueLastName: null, redAthleteId: null, blueAthleteId: null,
    redScore: 0, blueScore: 0, canUndo: false, undoLabel: null, leader: null, weightClass: null, revision: 1,
    ...patch,
  }).bouts[0];
}

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  stored.clear();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { confirm }),
    sessionStorage: { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored), removeItem: stored.delete.bind(stored) },
  });
  board = {
    id: 'cup', title: 'Кубок', organizer: false, canAssignSecretaries: false, status: 'live', enabled: true, isPublished: true,
    venues: [mat(3)], points: [1, 2, 4, 5], technicalDifference: 8,
  };
  access = {
    eventId: 'cup', title: 'Кубок', enabled: true, canActivate: false, ended: false, locked: true,
    secretaryProfile: 'greco-roman-v1', secretaryUntil: '2026-12-20T00:00:00Z',
    venues: [{ id: 'v3', number: 3, name: null, assignmentVersion: 3, secretaryName: 'Анна', secretaryAccountId: 'a' }],
    invitations: [], secretaries: [],
  };
  get.mockReset().mockImplementation(async url => {
    if (url === path) return board;
    if (url === '/v1/org/events/cup/secretaries') return access;
    return { items: [], nextCursor: null };
  });
  post.mockReset();
  put.mockReset().mockResolvedValue(undefined);
  confirm.mockReset().mockReturnValue(true);
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
  else Reflect.deleteProperty(globalThis, 'navigator');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

const button = (text: string) => tree.root.findAllByType('button').find(node => node.children.join('') === text)!;
const named = (label: string) => tree.root.findByProps({ 'aria-label': label });
const change = (name: string, value: string) =>
  act(() => tree.root.findByProps({ name }).props.onChange({ target: { value } }));
const submit = () => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
const advance = async (ms = 10) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
async function render() {
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><SecretaryPage params={{ eventId: 'cup' }} /></QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  await advance();
}

it('показывает организатору внешний источник и не даёт секретарю управлять счётом', async () => {
  board.organizer = true;
  board.venues = [{ ...mat(3), scoreSource: 'uww', canWrite: false }];
  await render();
  expect(JSON.stringify(tree.toJSON())).toContain('UWWTiming');
  expect(tree.root.findByProps({ href: '/dashboard/events/cup?step=4' })).toBeDefined();
  expect(button('Завершить схватку')).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});

it('возвращает организатора из пульта черновика к публикации без расписания', async () => {
  board = { ...board, isPublished: false, status: 'waiting', organizer: true };
  board.venues[0].bouts = [];
  await render();
  expect(tree.root.findByProps({ href: '/dashboard/events/cup?step=3' }).children.join('')).toBe('К публикации турнира');
  expect(button('Начать без имён')).toBeUndefined();
});

it('на пустом ковре сразу начинает без имён, даёт вести счёт и предупреждения по цвету', async () => {
  board.venues[0].bouts = [];
  await render();
  expect(button('Начать без имён')).toBeDefined();
  post.mockResolvedValueOnce(quick())
    .mockResolvedValueOnce(quick({ redScore: 2, revision: 2 }))
    .mockResolvedValueOnce(quick({ redScore: 2, revision: 3, blueWarnings: 1 }));
  act(() => { submit(); submit(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(bouts, { commandId: expect.any(String), assignmentVersion: 3 },
    expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(button('Начать без имён')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('Для старта нужны оба участника');
  act(() => { named('Красный +2').props.onClick(); });
  await advance();
  act(() => named('Предупреждение · Синий').props.onClick());
  await advance();
  expect(post.mock.calls.slice(1)).toMatchObject([
    [actions, { kind: 'score', revision: 1, corner: 'red', points: 2 }, {}],
    [actions, { kind: 'warning', revision: 2, corner: 'blue' }, {}],
  ]);
  act(() => button('Завершить схватку').props.onClick());
  confirm.mockReturnValueOnce(false);
  act(submit);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Красный — Синий · 2:0'));
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Победитель — Красный\n/));
});

it.each([
  { blue: '  ', expected: {}, name: null },
  { blue: ' Сидоров ', expected: { blueLabel: 'Сидоров' }, name: 'Сидоров' },
])('начинает с номером и необязательной второй подписью «$blue»', async ({ blue, expected, name }) => {
  board.venues[0].bouts = [];
  await render();
  for (const name of ['redLabel', 'blueLabel', 'weightClass']) {
    expect(tree.root.findByProps({ name }).props.maxLength).toBe(100);
  }
  change('redLabel', ' 103 ');
  change('blueLabel', blue);
  change('weightClass', ' 60 кг ');
  expect(button('Начать схватку')).toBeDefined();
  post.mockResolvedValueOnce(quick({ redLastName: '103', blueLastName: name, weightClass: '60 кг' }));
  act(submit);
  await advance();
  expect(post).toHaveBeenCalledWith(bouts, {
    commandId: expect.any(String), assignmentVersion: 3, redLabel: '103', weightClass: '60 кг', ...expected,
  }, expect.anything());
  expect(JSON.stringify(tree.toJSON())).toContain('60 кг');
});

it('после быстрой схватки возвращает выбранную пару, не меняя очередь и не запуская её автоматически', async () => {
  const first = mat(3, { id: 'one', status: 'waiting', sequence: 1 }).bouts[0];
  const next = { ...first, id: 'two', sequence: 2 };
  board.venues[0].bouts = [first, next];
  await render();
  expect(button('Начать без имён')).toBeUndefined();
  act(() => button('Выбрать').props.onClick());
  act(() => button('Быстрый старт вне очереди').props.onClick());
  expect(button('Начать схватку')).toBeUndefined();
  expect(button('Начать без имён')).toBeDefined();
  post.mockResolvedValueOnce(quick({ redScore: 1 }))
    .mockResolvedValueOnce(quick({ redScore: 1, revision: 2, status: 'finished', winner: 'red', victoryMethod: 'points' }));
  act(submit);
  await advance();
  expect(button('Быстрый старт вне очереди')).toBeUndefined();
  expect(client.getQueryData<Board>(['secretary-board', 'cup'])?.venues[0].bouts.slice(0, 2)).toEqual([first, next]);
  act(() => button('Завершить схватку').props.onClick());
  act(submit);
  await advance();
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(actions, expect.objectContaining({ kind: 'finish' }), expect.anything());
  expect(button('Начать схватку')).toBeDefined();
  expect(button('Выбрана').parent!.findByType('span').children[0]).toBe('№ 2');
});

it('меняет и стирает подписи только у быстрой схватки без перезаписи баллов', async () => {
  const live = quick({ redLastName: '19', blueLastName: '41', redScore: 5, revision: 6 });
  board.venues[0].bouts = [live];
  await render();
  act(() => button('Уточнить имена или номера').props.onClick());
  expect(tree.root.findByProps({ name: 'redLabel' }).props.value).toBe('19');
  expect(button('Сохранить подписи').props.disabled).toBe(true);
  change('redLabel', '  ');
  change('blueLabel', ' Петров ');
  put.mockResolvedValueOnce({ ...live, revision: 7, redLastName: null, blueLastName: 'Петров' });
  act(() => { submit(); submit(); });
  await advance();
  expect(put).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith(`${bouts}/b3/participants`, {
    commandId: expect.any(String), assignmentVersion: 3, revision: 6, redLabel: '', blueLabel: 'Петров',
  }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(post).not.toHaveBeenCalled();
  expect(button('Сохранить подписи')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).toContain('Петров');
  expect(named('Красный +1')).toBeDefined();
});

it('позволяет секретарю уточнить подписи в истории, пока на ковре идёт другая схватка', async () => {
  const old = quick({ id: 'old', status: 'finished', revision: 10, winner: 'red', victoryMethod: 'fall' });
  board.venues[0].bouts.unshift(old);
  await render();
  expect(button('Уточнить имена или номера')).toBeUndefined();
  act(() => tree.root.findByProps({ 'aria-expanded': false }).props.onClick());
  act(() => button('Уточнить имена или номера').props.onClick());
  expect(button('Исправить итог')).toBeUndefined();
  change('redLabel', '17');
  put.mockResolvedValueOnce({ ...old, redLastName: '17', revision: 11 });
  act(submit);
  await advance();
  expect(put).toHaveBeenCalledWith(`${bouts}/old/participants`, {
    commandId: expect.any(String), redLabel: '17', blueLabel: '', revision: 10, assignmentVersion: 3,
  }, expect.anything());
  expect(JSON.stringify(tree.toJSON())).toContain('17 — Синий');
  expect(named('Красный +2')).toBeDefined();
});

it('после закрытия назначений организатор может уточнить подписи, но не итог или счёт', async () => {
  board.organizer = true;
  board.status = 'finished';
  board.venues[0].canWrite = false;
  board.venues[0].bouts = [quick({ status: 'finished', winner: 'red', victoryMethod: 'fall' })];
  await render();
  act(() => tree.root.findByProps({ 'aria-expanded': false }).props.onClick());
  act(() => button('Уточнить имена или номера').props.onClick());
  expect(button('Сохранить подписи')).toBeDefined();
  expect(button('Исправить итог')).toBeUndefined();
  expect(button('Начать без имён')).toBeUndefined();
});

it('после потери ответа на старт проверяет ID в истории созданной схватки без повторной отправки', async () => {
  board.venues[0].bouts = [];
  await render();
  change('blueLabel', 'Петров');
  post.mockRejectedValueOnce(new Error('timeout'));
  act(submit);
  const { commandId } = post.mock.calls[0][1] as { commandId: string };
  expect(JSON.parse(stored.get('secretary-pending:cup')!)).toEqual({
    venueId: 'v3', assignmentVersion: 3, commandId, boutId: null,
  });
  board = { ...board, venues: [{ ...mat(3), bouts: [quick({ blueLastName: 'Петров' })] }] };
  get.mockImplementation(async url => {
    if (url === path) return board;
    return { items: [{ id: 'a', commandId, label: 'Начало схватки' }], nextCursor: null };
  });
  await advance();
  await advance();
  expect(get).toHaveBeenCalledWith(`${actions}?commandId=${commandId}`, expect.anything());
  expect(post).toHaveBeenCalledTimes(1);
  expect(stored.size).toBe(0);
  expect(JSON.stringify(tree.toJSON())).toContain('Сохранено');
  expect(named('Синий +4')).toBeDefined();
});

it('при ручном повторе старта после таймаута сохраняет ID команды, пока поля не изменились', async () => {
  board.venues[0].bouts = [];
  await render();
  post.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(quick({ redLastName: '9' }));
  act(submit);
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('Нет подтверждения');
  act(submit);
  await advance();
  expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
  change('redLabel', '9');
  act(submit);
  await advance();
  const { commandId } = post.mock.calls[0][1] as { commandId: string };
  expect(post.mock.calls[2][1]).toMatchObject({ redLabel: '9', commandId: expect.not.stringMatching(commandId) });
});

it('если во время обрыва пару уже завершили, следующее нажатие без имён начинает новую схватку', async () => {
  board.venues[0].bouts = [];
  await render();
  post.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(quick({ id: 'next' }));
  act(submit);
  const { commandId } = post.mock.calls[0][1] as { commandId: string };
  board = { ...board, venues: [{ ...mat(3), bouts: [quick({ status: 'finished' })] }] };
  get.mockImplementation(async url => url === path ? board : { items: [{ id: 'a', commandId }], nextCursor: null });
  await advance();
  await advance();
  expect(get).toHaveBeenCalledWith(`${actions}?commandId=${commandId}`, expect.anything());
  act(submit);
  await advance();
  expect(post.mock.calls[1][1]).not.toEqual(post.mock.calls[0][1]);
  expect(named('Красный +1')).toBeDefined();
});

it('запоздалый ответ на старт не дублирует схватку и не затирает более свежий счёт', async () => {
  board.venues[0].bouts = [];
  await render();
  let release!: (bout: Bout) => void;
  post.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  act(submit);
  const newer = quick({ revision: 2, redScore: 4 });
  board = { ...board, venues: [{ ...mat(3), bouts: [newer] }] };
  await act(async () => { await client.invalidateQueries({ queryKey: ['secretary-board', 'cup'] }); });
  await advance();
  release(quick());
  await advance();
  expect(client.getQueryData<Board>(['secretary-board', 'cup'])?.venues[0].bouts).toEqual([newer]);
});

it('при потере связи блокирует быстрый старт, после передачи ковра скрывает ввод и прежние подписи', async () => {
  board.organizer = true;
  board.venues[0].bouts = [];
  await render();
  change('redLabel', 'Петров');
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(tree.root.findByType('fieldset').props.disabled).toBe(true);
  act(submit);
  expect(post).not.toHaveBeenCalled();
  const venue = { ...mat(3), bouts: [quick({ status: 'finished' })], canWrite: false, assignmentVersion: 4 };
  board = { ...board, venues: [venue] };
  act(() => { window.dispatchEvent(new Event('online')); });
  await advance();
  act(() => tree.root.findByProps({ 'aria-expanded': false }).props.onClick());
  expect(button('Начать без имён')).toBeUndefined();
  expect(button('Уточнить имена или номера')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('Петров');
});

it('после конфликта не повторяет правку подписей по новой версии и показывает свежие имена', async () => {
  board.venues[0].bouts = [quick()];
  await render();
  act(() => button('Уточнить имена или номера').props.onClick());
  change('redLabel', 'Устаревшая подпись');
  put.mockRejectedValueOnce(new ApiRequestError(409, 'SCOREBOARD_CHANGED', 'Конфликт'));
  board = { ...board, venues: [{ ...mat(3), bouts: [quick({ revision: 2, redLastName: 'Новая подпись' })] }] };
  act(submit);
  await advance();
  expect(put).toHaveBeenCalledTimes(1);
  expect(button('Сохранить подписи')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).toContain('Новая подпись');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Устаревшая подпись');
});

it('не запускает неполную пару из очереди как быструю и не правит зарегистрированных участников', async () => {
  const waiting = mat(3, { status: 'waiting', redAthleteId: 'athlete', blueLastName: null }).bouts[0];
  const finished = mat(3, { id: 'old', status: 'finished', redAthleteId: 'athlete' }).bouts[0];
  board.venues[0].bouts = [waiting, finished];
  await render();
  act(() => tree.root.findByProps({ 'aria-expanded': false }).props.onClick());
  expect(button('Уточнить имена или номера')).toBeUndefined();
  expect(button('Начать схватку')).toBeUndefined();
  expect(button('Быстрый старт вне очереди')).toBeDefined();
});

it('требует выбрать один из нескольких ковров и начисляет только выбранной паре', async () => {
  board.venues = [mat(1, { status: 'waiting' }), mat(3)];
  await render();
  expect(tree.root.findAllByType('fieldset')).toHaveLength(0);
  expect(button('Доступ')).toBeUndefined();
  expect(get.mock.calls.some(([url]) => url.startsWith('/v1/org'))).toBe(false);
  expect(named('Ковры турнира').props.role).toBe('group');
  const cards = named('Ковры турнира').findAllByType('button');
  expect(JSON.stringify(cards[0].findAllByType('span')[0].children)).toContain('Ковёр № 3');
  act(() => cards[0].props.onClick());
  expect(cards[0].props['aria-pressed']).toBe(true);
  expect(tree.root.findAllByProps({ 'aria-label': 'Синий +3' })).toHaveLength(0);
  const corners = named('Участники схватки');
  expect(corners.findAllByProps({ 'aria-live': 'polite' })).toHaveLength(2);
  const changed = mat(3, { revision: 8, blueScore: 3, leader: null });
  post.mockImplementationOnce(async () => {
    board = { ...board, venues: [mat(1), changed] };
    return changed.bouts[0];
  });
  const press = named('Синий +2').props.onClick;
  act(() => { press(); press(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(actions, {
    commandId: expect.any(String), revision: 7, assignmentVersion: 3, kind: 'score', corner: 'blue', points: 2, reason: 'action',
  }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(cards[0].props['aria-pressed']).toBe(true);
  expect(button('Лидер · Синий')).toBeDefined();
  expect(stored.size).toBe(0);
});

it('согласует третье предупреждение и победителя одним действием', async () => {
  board.venues = [mat(3, { redWarnings: 2 })];
  await render();
  confirm.mockReturnValueOnce(false);
  act(() => named('Предупреждение · Красный').props.onClick());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Михайлов (Синий)'));
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce(mat(3, { status: 'finished' }).bouts[0]);
  act(() => named('Предупреждение · Красный').props.onClick());
  await advance();
  expect(post.mock.calls[0][1]).toMatchObject({ kind: 'warning', corner: 'red', confirmThird: true, points: 0 });
});

it.each([7, 8])('предлагает техническое превосходство по порогу API при разнице %i', async difference => {
  board.venues = [mat(3, { redScore: difference, blueScore: 0 })];
  await render();
  expect(named('Синий −1').props.disabled).toBe(true);
  act(() => button('Завершить схватку').props.onClick());
  expect(tree.root.findAllByType('option').find(node => node.props.value === 'technical')!.props.disabled)
    .toBe(difference < board.technicalDifference);
  expect(post).not.toHaveBeenCalled();
});

it('оставляет последний снимок без связи и убирает его при отзыве доступа', async () => {
  await render();
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(tree.root.findByType('fieldset').props.disabled).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain('Иванов');
  get.mockRejectedValue(new ApiRequestError(404, 'NOT_FOUND', 'Нет доступа'));
  act(() => { window.dispatchEvent(new Event('online')); });
  await advance();
  expect(tree.root.findAllByType('fieldset')).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).not.toContain('Иванов');
});

it('после пропажи ответа проверяет ID в истории и не отправляет повторный POST', async () => {
  await render();
  post.mockRejectedValueOnce(new Error('offline'));
  act(() => { named('Красный +4').props.onClick(); });
  const { commandId } = post.mock.calls[0][1] as { commandId: string };
  get.mockImplementation(async url => {
    if (url === path) return { ...board, venues: [mat(3, { redScore: 7, revision: 8 })] };
    return { items: [{ id: 'a', commandId, label: 'Красный +4' }], nextCursor: null };
  });
  await advance();
  await advance();
  expect(get).toHaveBeenCalledWith(`${actions}?commandId=${commandId}`, expect.anything());
  expect(post).toHaveBeenCalledTimes(1);
  expect(stored.size).toBe(0);
  expect(JSON.stringify(tree.toJSON())).toContain('Сохранено');
});

it('после перезагрузки ждёт свежий снимок при подтверждении спорной команды', async () => {
  const commandId = crypto.randomUUID();
  stored.set('secretary-pending:cup', JSON.stringify({ commandId, venueId: 'v3', boutId: 'b3' }));
  let release!: (snapshot: Board) => void;
  const next = new Promise<Board>(resolve => { release = resolve; });
  let requests = 0;
  get.mockImplementation(async url => {
    if (url === path) return requests++ ? next : board;
    if (url === `${actions}?commandId=${commandId}`) return { items: [{ commandId, revision: 8 }], nextCursor: null };
    return { items: [], nextCursor: null };
  });
  await render();
  await advance();
  expect(tree.root.findByType('fieldset').props.disabled).toBe(true);
  release({ ...board, venues: [mat(3, { revision: 8, blueScore: 3, leader: null })] });
  await advance();
  expect(button('Лидер · Синий')).toBeDefined();
  expect(tree.root.findByType('fieldset').props.disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
  expect(stored.size).toBe(0);
});

it('при 1:1 требует решения о преимуществе для победы по баллам', async () => {
  board.venues = [mat(3, { redScore: 1, blueScore: 1, leader: null })];
  await render();
  act(() => button('Завершить схватку').props.onClick());
  const byPoints = () => tree.root.findAllByType('option').find(node => node.props.value === 'points')!;
  expect(byPoints().props.disabled).toBe(true);
  expect(button('Лидер · Синий').props.disabled).toBe(true);
  const reason = 'Технический балл после пассивности';
  act(() => tree.root.findByType('input').props.onChange({ target: { value: reason } }));
  post.mockResolvedValueOnce({ ...board.venues[0].bouts[0], leader: 'blue', revision: 8 });
  act(() => { button('Лидер · Синий').props.onClick(); });
  await advance();
  expect(post.mock.calls[0][1]).toMatchObject({ kind: 'leader', corner: 'blue', reason });
  act(() => button('Завершить схватку').props.onClick());
  expect(byPoints().props.disabled).toBe(false);
  expect(tree.root.findAllByType('select').some(select => select.props.disabled && select.props.value === 'blue')).toBe(true);
});

it('до старта у назначенного секретаря нет записи и управления турниром', async () => {
  board.status = 'waiting';
  board.venues = [mat(3, { status: 'waiting' })];
  await render();
  expect(button('Начать схватку')).toBeUndefined();
  expect(button('Начать без имён')).toBeUndefined();
  expect(button('Быстрый старт вне очереди')).toBeUndefined();
  expect(button('Неявка')).toBeUndefined();
  expect(tree.root.findAllByProps({ href: '/dashboard/scoreboard?eventId=cup' })).toHaveLength(0);
});

it('исполнитель без права назначения ведёт счёт без запроса контактов секретарей', async () => {
  board.organizer = true;
  await render();
  expect(named('Красный +4')).toBeDefined();
  expect(button('Доступ')).toBeUndefined();
  expect(get.mock.calls.map(([url]) => url)).not.toContain('/v1/org/events/cup/secretaries');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Анна');
});

it('при отзыве права назначения скрывает открытую вкладку и переводит на ковры', async () => {
  board = { ...board, organizer: true, canAssignSecretaries: true };
  await render();
  act(() => button('Доступ').props.onClick());
  expect(button('Добавить секретаря')).toBeDefined();
  board = { ...board, canAssignSecretaries: false };
  await act(async () => { await client.invalidateQueries({ queryKey: ['secretary-board', 'cup'] }); });
  await advance();
  expect(button('Доступ')).toBeUndefined();
  expect(button('Добавить секретаря')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('Анна');
  expect(named('Красный +4')).toBeDefined();
});

it('на выключенном пульте даёт исполнителю без права назначения перейти к табло', async () => {
  board = { ...board, organizer: true, enabled: false, venues: [] };
  await render();
  expect(tree.root.findByProps({ href: '/dashboard/scoreboard?eventId=cup' }).children).toContain('Базовое табло');
  expect(button('Включить профиль')).toBeUndefined();
  expect(get.mock.calls.map(([url]) => url)).not.toContain('/v1/org/events/cup/secretaries');
});

it('при передаче оставляет организатору чтение и подтверждённый возврат ковра', async () => {
  board.organizer = true;
  board.canAssignSecretaries = true;
  board.venues[0].canWrite = false;
  await render();
  expect(tree.root.findAllByProps({ 'aria-label': 'Красный +4' })).toHaveLength(0);
  act(() => button('Доступ').props.onClick());
  confirm.mockReturnValueOnce(false);
  act(() => button('Забрать себе').props.onClick());
  expect(put).not.toHaveBeenCalled();
  act(() => button('Забрать себе').props.onClick());
  await advance();
  expect(put).toHaveBeenCalledWith('/v1/org/events/cup/venues/v3/secretary', {
    accountId: null, assignmentVersion: 3,
  });
});

it.each([true, false])('даёт включить профиль лишь с разрешения API · canActivate=%s', async canActivate => {
  board = { ...board, enabled: false, organizer: true, canAssignSecretaries: true, venues: [] };
  access = { ...access, enabled: false, canActivate, secretaryProfile: null, locked: false };
  await render();
  expect(tree.root.findByProps({ href: '/dashboard/scoreboard?eventId=cup' }).children).toContain('Базовое табло');
  if (canActivate) {
    act(() => { button('Включить профиль').props.onClick(); });
    await advance();
    expect(put).toHaveBeenCalledWith('/v1/org/events/cup/secretary-profile', { profile: 'greco-roman-v1' });
  } else {
    expect(button('Включить профиль')).toBeUndefined();
    expect(put).not.toHaveBeenCalled();
  }
});

it('выбор всех ковров при приглашении не включает созданные позднее', async () => {
  board.organizer = true;
  board.canAssignSecretaries = true;
  await render();
  act(() => button('Доступ').props.onClick());
  act(() => button('Добавить секретаря').props.onClick());
  expect(button('Отправить приглашение').props.disabled).toBe(true);
  act(() => named('Получатель приглашения').props.onChange({ target: { value: 'secretary@example.test' } }));
  act(() => button('Выбрать').props.onClick());
  act(() => button('Выбрать все').props.onClick());
  access = { ...access, venues: [...access.venues, { ...access.venues[0], id: 'v4', number: 4 }] };
  await act(async () => { await client.invalidateQueries({ queryKey: ['secretary-access', 'cup'] }); });
  await advance();
  expect(tree.root.findAllByProps({ type: 'checkbox' }).filter(input => !input.props.name)
    .map(input => input.props.checked)).toEqual([true, false]);
  const data = new FormData();
  data.set('password', 'fixture');
  data.set('createAccount', 'on');
  const password = { value: 'fixture' };
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    await act(async () => {
      await tree.root.findByType('form').props.onSubmit({
        preventDefault: jest.fn(), currentTarget: { querySelector: () => password },
      });
    });
    expect(post).toHaveBeenCalledWith('/v1/org/events/cup/secretary-invitations', {
      email: 'secretary@example.test', password: 'fixture', createAccount: true, venueIds: ['v3'], assignmentVersions: [3],
    });
    expect(password.value).toBe('');
  } finally { formData.mockRestore(); }
});

it.each(['ID', 'QR'])('приглашает секретаря через %s с версией выбранного ковра', async method => {
  board = { ...board, organizer: true, canAssignSecretaries: true };
  await render();
  act(() => button('Доступ').props.onClick());
  act(() => button('Добавить секретаря').props.onClick());
  const publicId = '643112611222333';
  const link = 'https://example.test/profile#secretaryApplication=' + 'A'.repeat(43);
  if (method === 'QR') {
    act(() => button('Ссылка или QR').props.onClick());
    post.mockResolvedValueOnce({ link, expiresAt: '2026-12-24T00:00:00Z' });
  } else {
    get.mockResolvedValueOnce({ publicId, displayName: 'Анна' });
    act(() => named('Получатель приглашения').props.onChange({ target: { value: publicId } }));
    await act(async () => button('Найти').props.onClick());
    const choice = tree.root.findAllByType('span').find(node => node.children.includes('Выбрать'));
    act(() => choice!.parent!.props.onClick());
  }
  act(() => button('Выбрать все').props.onClick());
  const data = new FormData();
  data.set('password', 'fixture');
  const password = { value: 'fixture' };
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    await act(async () => tree.root.findByType('form').props.onSubmit({
      preventDefault: jest.fn(), currentTarget: { querySelector: () => password },
    }));
    expect(post).toHaveBeenCalledWith('/v1/org/events/cup/secretary-invitations' + (method === 'QR' ? '/link' : ''), {
      ...(method === 'ID' && { publicId }), password: 'fixture', venueIds: ['v3'], assignmentVersions: [3],
    });
    expect(password.value).toBe('');
    if (method === 'QR') {
      expect(named('Ссылка на приглашение').props.value).toBe(link);
      expect(JSON.stringify(tree.toJSON())).toContain('QR-код ссылки');
      act(() => button('Готово').props.onClick());
      expect(JSON.stringify(tree.toJSON())).not.toContain(link);
    }
  } finally { formData.mockRestore(); }
});

it('не отправляет приглашение после смены ответственного на выбранном ковре', async () => {
  board = { ...board, organizer: true, canAssignSecretaries: true };
  await render();
  act(() => button('Доступ').props.onClick());
  act(() => button('Добавить секретаря').props.onClick());
  act(() => button('Ссылка или QR').props.onClick());
  act(() => button('Выбрать все').props.onClick());
  expect(button('Создать ссылку').props.disabled).toBe(false);
  access = { ...access, venues: [{ ...access.venues[0], assignmentVersion: 4 }] };
  await act(async () => { await client.invalidateQueries({ queryKey: ['secretary-access', 'cup'] }); });
  await advance();
  expect(button('Создать ссылку').props.disabled).toBe(true);
  expect(button('Выбрать ковры заново')).toBeDefined();
  expect(post).not.toHaveBeenCalled();
});

it('даёт запросить замену на свой ковёр без блокировки счёта', async () => {
  await render();
  post.mockResolvedValueOnce(undefined);
  act(() => button('Запросить замену').props.onClick());
  await advance();
  expect(post).toHaveBeenCalledWith('/v1/me/secretary-events/cup/venues/v3/replacement', { assignmentVersion: 3 });
  expect(JSON.stringify(tree.toJSON())).toContain('управление остаётся у вас');
  expect(named('Красный +1')).toBeDefined();
});

it('показывает замену исполнителю, назначенному секретарём, без выдачи доступа к чужим назначениям', async () => {
  board = { ...board, organizer: true, canAssignSecretaries: false };
  get.mockImplementation(async url => url === path ? board : { items: [{ eventId: 'cup', venues: [{ id: 'v3' }] }] });
  await render();
  expect(button('Запросить замену')).toBeDefined();
  expect(get.mock.calls.map(([url]) => url)).not.toContain('/v1/org/events/cup/secretaries');
});

it('показывает организатору ID заявителя и требует пароль для подтверждения', async () => {
  board = { ...board, organizer: true, canAssignSecretaries: true };
  access.invitations = [{
    id: 'invite', applicant: true, email: null, displayName: 'Анна', publicId: '643112611222333',
    venueIds: ['v3'], status: 'pending', expiresAt: '2026-12-24T00:00:00Z',
  }];
  access.venues[0].replacementRequested = true;
  await render();
  act(() => button('Доступ').props.onClick());
  expect(JSON.stringify(tree.toJSON())).toContain('643 112 611 222 333');
  expect(JSON.stringify(tree.toJSON())).toContain('Секретарь просит замену');
  expect(button('Отклонить заявку')).toBeDefined();
  expect(tree.root.findByProps({ name: 'password' }).props.required).toBe(true);
  const data = new FormData();
  data.set('password', 'fixture');
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn(), currentTarget: { reset: jest.fn() } }));
    await advance();
    expect(post).toHaveBeenCalledWith('/v1/org/events/cup/secretary-invitations/invite/approve', { password: 'fixture' });
  } finally { formData.mockRestore(); }
});

it('при конфликте обновляет версию без повтора действия и предлагает сверить счёт', async () => {
  await render();
  board = { ...board, venues: [mat(3, { revision: 8, redScore: 4 })] };
  post.mockRejectedValueOnce(new ApiRequestError(409, 'SCOREBOARD_CHANGED', 'Конфликт'));
  act(() => { named('Красный +1').props.onClick(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('Проверьте');
  expect(client.getQueryData<Board>(['secretary-board', 'cup'])?.venues[0].bouts[0].revision).toBe(8);
  expect(stored.size).toBe(0);
});

it('исправляет только предыдущую пару, требуя причину и подтверждение организатора', async () => {
  board.organizer = true;
  const old = mat(3, { id: 'old', sequence: 13, status: 'finished', winner: 'red', victoryMethod: 'points' }).bouts[0];
  board.venues[0].bouts.unshift(old);
  await render();
  act(() => tree.root.findByProps({ 'aria-expanded': false }).props.onClick());
  act(() => button('Исправить итог').props.onClick());
  const data = new FormData();
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    act(() => tree.root.findAllByProps({ inputMode: 'numeric' })[1].props.onChange({ target: { value: '4' } }));
    act(submit);
    expect(confirm).not.toHaveBeenCalled();
    data.set('reason', 'Уточнение протокола');
    confirm.mockReturnValueOnce(false);
    act(submit);
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce({ ...old, revision: 8, winner: 'blue', blueScore: 4 });
    act(submit);
    await advance();
    expect(post).toHaveBeenCalledWith(`${path}/venues/v3/bouts/old/actions`, expect.objectContaining({
      kind: 'correct', corner: 'blue', redScore: 3, blueScore: 4, method: 'points', reason: 'Уточнение протокола',
    }), expect.anything());
    expect(named('Синий +4')).toBeDefined();
  } finally { formData.mockRestore(); }
});

it('оставляет ручной доступ, показывает тариф прямо у профиля и проверяет оплату без боковой панели', async () => {
  board = { ...board, enabled: false, organizer: true, canAssignSecretaries: true, venues: [] };
  access = { ...access, enabled: false, canActivate: true, secretaryProfile: null, locked: false,
    secretaryUntil: '2086-01-01T00:00:00Z' };
  const shop = { orgId: 'club', organization: 'Орг' };
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><PluginContext.Provider value={{ shop, open: false, show: jest.fn() }}>
      <SecretaryPage params={{ eventId: 'cup' }} />
    </PluginContext.Provider></QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  await advance();
  expect(button('Включить профиль')).toBeDefined();
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce({
    plans: [{ id: 'secretary-month', product: 'secretary', amountRub: 499, days: 30 }],
    products: [{ product: 'secretary', status: 'available', validUntil: access.secretaryUntil }],
  });
  act(() => button('Продлить табло').props.onClick());
  await advance();
  const content = () => JSON.stringify(tree.toJSON());
  expect(content()).toContain('31.12.2085');
  expect(content()).toContain('Продлить за 499 ₽');
  expect(content()).toContain('30.01.2086');
  expect(content()).toContain('UWW Arena');
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
  expect(put).not.toHaveBeenCalled();
});

it('даёт продлить табло из «Доступа» во время турнира с закреплённым профилем', async () => {
  board = { ...board, organizer: true, canAssignSecretaries: true };
  access.secretaryUntil = '2099-01-02T00:00:00.000Z';
  const assign = jest.fn();
  Object.assign(window, { location: { assign, hash: '#access' } });
  const shop = { orgId: 'club', organization: 'Орг' };
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><PluginContext.Provider value={{ shop, open: false, show: jest.fn() }}>
      <SecretaryPage params={{ eventId: 'cup' }} />
    </PluginContext.Provider></QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  await advance();
  post.mockResolvedValueOnce({
    plans: [{ id: 'secretary-month', product: 'secretary', amountRub: 499, days: 30 }],
    products: [{ product: 'secretary', status: 'succeeded', validUntil: access.secretaryUntil }],
  });
  act(() => button('Продлить табло').props.onClick());
  await advance();
  const pay = (label: string) => tree.root.findAllByType('button').find(node => node.children.includes(label))!;
  act(() => pay('Продлить за 499 ₽').props.onClick());
  expect(JSON.stringify(tree.toJSON())).toContain('31.01.2099');
  post.mockResolvedValueOnce({ confirmationUrl: 'https://yoomoney.ru/checkout/payments/test' });
  act(() => pay('Перейти в ЮKassa').props.onClick());
  await advance();
  expect(post).toHaveBeenLastCalledWith('/v1/org/test-payments', {
    product: 'secretary', planId: 'secretary-month', expectedOrgId: 'club', entry: 'secretary',
    eventId: 'cup', renewFrom: access.secretaryUntil,
  });
  expect(put).not.toHaveBeenCalled();
});
