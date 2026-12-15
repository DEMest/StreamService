import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import type { Access, Board, Bout, Venue } from '@/components/dashboard/secretary/secretary';
import SecretaryPage from './page';

jest.mock('next/link', () => 'a');
jest.mock('@/components/DashboardLayout', () => ({ DashboardLayout: 'main' }));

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
const actions = `${path}/venues/v3/bouts/b3/actions`;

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
    id: 'cup', title: 'Кубок', organizer: false, status: 'live', enabled: true, isPublished: true,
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
const advance = async (ms = 10) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
async function render() {
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><SecretaryPage params={{ eventId: 'cup' }} /></QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
  await advance();
}

it('требует выбрать один из нескольких ковров и начисляет только выбранной паре', async () => {
  board.venues = [mat(1, { status: 'waiting' }), mat(3)];
  await render();
  expect(tree.root.findAllByType('fieldset')).toHaveLength(0);
  expect(button('Доступ')).toBeUndefined();
  expect(get.mock.calls.some(([url]) => url.startsWith('/v1/org'))).toBe(false);
  const cards = named('Ковры турнира').findAllByType('button');
  expect(JSON.stringify(cards[0].findAllByType('span')[0].children)).toContain('Ковёр № 3');
  act(() => cards[0].props.onClick());
  expect(cards[0].props['aria-pressed']).toBe(true);
  expect(tree.root.findAllByProps({ 'aria-label': 'Синий +3' })).toHaveLength(0);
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
  expect(button('Неявка')).toBeUndefined();
  expect(tree.root.findAllByProps({ href: '/dashboard/scoreboard?eventId=cup' })).toHaveLength(0);
});

it('при передаче оставляет организатору чтение и подтверждённый возврат ковра', async () => {
  board.organizer = true;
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
  board = { ...board, enabled: false, organizer: true, venues: [] };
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
  await render();
  act(() => button('Доступ').props.onClick());
  act(() => button('Добавить секретаря').props.onClick());
  expect(button('Отправить приглашение').props.disabled).toBe(true);
  act(() => button('Выбрать все').props.onClick());
  access = { ...access, venues: [...access.venues, { ...access.venues[0], id: 'v4', number: 4 }] };
  await act(async () => { await client.invalidateQueries({ queryKey: ['secretary-access', 'cup'] }); });
  await advance();
  expect(tree.root.findAllByProps({ type: 'checkbox' }).filter(input => !input.props.name)
    .map(input => input.props.checked)).toEqual([true, false]);
  const data = new FormData();
  data.set('email', 'secretary@example.test');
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
      email: 'secretary@example.test', password: 'fixture', createAccount: true, venueIds: ['v3'],
    });
    expect(password.value).toBe('');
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
  const submit = () => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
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
