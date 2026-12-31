import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiSchemas } from '@/lib/api';
import { EventBouts } from './EventBouts';

jest.mock('next/link', () => 'a');

const event = {
  id: 'cup', title: 'Кубок', startsOn: '2026-12-15', endsOn: '2026-12-15', sport: 'Борьба',
  level: 'local', timeZone: 'Asia/Novosibirsk', city: 'Новосибирск', address: null, lat: null, lng: null,
  regionCode: null, posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null,
  venues: [{ id: 'mat', number: 1, name: null, streamId: null, quad: null }],
  bouts: (['waiting', 'live', 'finished'] as const).map((status, i) => ({
    id: 'bout' + i, status, venueId: 'mat', sequence: i + 1, localTime: null,
    weightClass: null, red: null, blue: null,
  })),
} satisfies ApiSchemas['StudioTournamentDto'];
const path = '/api/v1/org/events/cup/bouts/bout2/highlights';
const candidates = Array.from({ length: 7 }, (_, i) => ({
  actionId: String(i), points: i === 0 ? 5 : 1, corner: i % 2 ? 'blue' : 'red',
  startsAt: `2026-12-15T10:0${i}:10Z`, endsAt: `2026-12-15T10:0${i}:25Z`,
}));
const auto = { actionIds: null, candidates, highlights: candidates.slice(0, 6) };
const request = jest.spyOn(globalThis, 'fetch');
let tree: ReactTestRenderer;
let client: QueryClient;
const button = (label: string) => tree.root.findAllByType('button').find(node => node.children.includes(label))!;
const boxes = () => tree.root.findAllByProps({ type: 'checkbox' });
const advance = async () => { await act(async () => { await jest.advanceTimersByTimeAsync(10); }); };
async function click(label: string) {
  act(() => button(label).props.onClick());
  await advance();
}

beforeEach(() => {
  jest.useFakeTimers();
  request.mockReset();
  client = new QueryClient();
  act(() => {
    tree = create(<QueryClientProvider client={client}><EventBouts event={event} refresh={jest.fn()} /></QueryClientProvider>);
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => request.mockRestore());

function showTournament(data: ApiSchemas['StudioTournamentDto']) {
  act(() => {
    tree.update(<QueryClientProvider client={client}><EventBouts event={data} refresh={jest.fn()} /></QueryClientProvider>);
  });
}

it('ведёт от включения «Секретаря» к публикации без расписания, запуску турнира и пульту', async () => {
  const empty = { ...event, bouts: [] };
  showTournament(empty);
  expect(button('Опубликовать премьеру').props.disabled).toBe(true);
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary' })).toBeDefined();
  showTournament({ ...empty, secretaryEnabled: true });
  expect(button('Опубликовать премьеру').props.disabled).toBe(false);
  expect(JSON.stringify(tree.toJSON())).toContain('без списка схваток');
  request.mockResolvedValueOnce(Response.json({ id: event.id }));
  await click('Опубликовать премьеру');
  expect(request).toHaveBeenCalledWith('/api/v1/org/events/cup/publish', expect.objectContaining({ method: 'POST' }));
  const published = { ...empty, secretaryEnabled: true, publishedAt: '2026-12-15T10:00:00Z' };
  showTournament(published);
  expect(tree.root.findByProps({ href: '/dashboard/scoreboard?eventId=cup' })).toBeDefined();
  showTournament({ ...published, startedAt: published.publishedAt });
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary' })).toBeDefined();
});

it('разрешает премьеру с незаполненными раундами Arena и показывает, откуда придут имена', () => {
  const athlete = { firstName: 'Иван', lastName: 'Петров', school: null, birthYear: null, photoUrl: null };
  const first = { ...event.bouts[0], red: { ...athlete, id: 'r' }, blue: { ...athlete, id: 'b', lastName: 'Ким' } };
  const bouts: ApiSchemas['StudioScheduledBoutDto'][] = [
    first, { ...first, id: 'semi', blue: null, pendingArenaRound: 'semifinal' },
    { ...event.bouts[0], id: 'bronze', pendingArenaRound: 'bronze' },
    { ...event.bouts[0], id: 'final', pendingArenaRound: 'final' },
  ];
  showTournament({ ...event, bouts });
  expect(button('Опубликовать премьеру').props.disabled).toBe(false);
  const text = JSON.stringify(tree.toJSON());
  for (const label of ['Полуфинал', 'За бронзу', 'Финал', 'из Arena']) expect(text).toContain(label);
  expect(tree.root.findAllByType('button').filter(node => node.children.includes('Изменить'))).toHaveLength(1);
  showTournament({ ...event, bouts: [...bouts, { ...first, id: 'manual', red: null }] });
  expect(button('Опубликовать премьеру').props.disabled).toBe(true);
});

it('даже с «Секретарём» требует пару для добавленных в расписание схваток', () => {
  showTournament({ ...event, secretaryEnabled: true });
  expect(button('Опубликовать премьеру').props.disabled).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain('укажите обоих спортсменов');
});

it('показывает недостающие данные черновика и блокирует публикацию с «Секретарём»', () => {
  showTournament({ ...event, secretaryEnabled: true, bouts: [], title: '', datesPending: true, level: '' });
  expect(button('Опубликовать премьеру').props.disabled).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain('укажите название турнира');
});

it('различает временные углы, подставляет фамилию и оставляет номер вне полей имени', async () => {
  showTournament({ ...event, bouts: [{ ...event.bouts[0], redLabel: '№ 2', blueLabel: 'Смолин' }] });
  expect(JSON.stringify(tree.toJSON())).toContain('Смолин');
  expect(JSON.stringify(tree.toJSON())).toContain('№ 2');
  expect(button('Опубликовать премьеру').props.disabled).toBe(true);
  await click('Изменить');
  expect(tree.root.findByProps({ name: 'blueLast' }).props.defaultValue).toBe('Смолин');
  expect(tree.root.findByProps({ name: 'redLast' }).props.defaultValue).toBeFalsy();
  expect(button('Сохранить схватку')).toBeDefined();
});

it('для быстрой схватки показывает подписи и ссылку на пульт вместо замены пары', () => {
  showTournament({
    ...event, secretaryEnabled: true, publishedAt: '2026-12-15T10:00:00Z',
    bouts: [{ ...event.bouts[1], quickStart: true, redLabel: '№ 17', blueLabel: null }],
  });
  expect(JSON.stringify(tree.toJSON())).toContain('№ 17 — Синий');
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary' })).toBeDefined();
  expect(button('Изменить')).toBeUndefined();
  expect(button('Удалить')).toBeUndefined();
});

it('загружает моменты только по нажатию у завершённой схватки и сохраняет замену в выбранном порядке', async () => {
  expect(request).not.toHaveBeenCalled();
  expect(tree.root.findAllByType('button').filter(node => node.children.includes('Лучшие моменты'))).toHaveLength(1);
  request.mockResolvedValueOnce(Response.json(auto));
  await click('Лучшие моменты');
  expect(request).toHaveBeenCalledWith(path, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(boxes().map(box => box.props.checked)).toEqual([true, true, true, true, true, true, false]);
  expect(boxes()[6].props.disabled).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain('17:00:10');
  act(() => boxes()[1].props.onChange());
  expect(boxes()[6].props.disabled).toBe(false);
  act(() => boxes()[6].props.onChange());
  const actionIds = ['0', '2', '3', '4', '5', '6'];
  request.mockResolvedValueOnce(Response.json({ ...auto, actionIds, highlights: actionIds.map(id => candidates[Number(id)]) }));
  await click('Сохранить моменты');
  expect(request).toHaveBeenLastCalledWith(path, expect.objectContaining({ method: 'PUT', body: JSON.stringify({ actionIds }) }));
  expect(boxes()[1].props.checked).toBe(false);
  expect(button('Сохранить моменты').props.disabled).toBe(true);
});

it('различает запись целиком и автоматический выбор, оставляет правки при ошибке', async () => {
  request.mockResolvedValueOnce(Response.json(auto));
  await click('Лучшие моменты');
  await click('Убрать все');
  request.mockResolvedValueOnce(Response.json({ message: 'Не удалось сохранить' }, { status: 503 }));
  await click('Сохранить моменты');
  expect(tree.root.findByProps({ role: 'alert' })).toBeDefined();
  expect(boxes().every(box => !box.props.checked)).toBe(true);
  request.mockResolvedValueOnce(Response.json({ ...auto, actionIds: [], highlights: [] }));
  await click('Сохранить моменты');
  expect(request).toHaveBeenLastCalledWith(path, expect.objectContaining({ body: '{"actionIds":[]}' }));
  await click('Вернуть автовыбор');
  expect(boxes().filter(box => box.props.checked)).toHaveLength(6);
  request.mockResolvedValueOnce(Response.json(auto));
  await click('Сохранить моменты');
  expect(request).toHaveBeenLastCalledWith(path, expect.objectContaining({ body: '{"actionIds":null}' }));
});

it('при ошибке предлагает повторить, без оценённых действий объясняет показ полной записи', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click('Лучшие моменты');
  request.mockResolvedValueOnce(Response.json({ actionIds: null, highlights: [], candidates: [] }));
  await click('Повторить');
  expect(JSON.stringify(tree.toJSON())).toContain('целиком');
  expect(button('Сохранить моменты')).toBeUndefined();
});
