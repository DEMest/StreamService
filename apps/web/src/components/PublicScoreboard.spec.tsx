import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, type ApiSchemas } from '@/lib/api';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { PublicScoreboard } from './PublicScoreboard';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({ CaretLeft: 'svg' }));
jest.mock('@/lib/socket', () => ({ createScoreboardSocket: () => mockSocket }));

const handlers = new Map<string, (message?: unknown) => void>();
const mockSocket = {
  connected: true,
  on(event: string, handler: () => void) { handlers.set(event, handler); return this; },
  timeout() { return this; },
  emitWithAck: jest.fn().mockResolvedValue({ ok: true }),
  connect() { handlers.get('connect')?.(); },
  disconnect() {},
  removeAllListeners() { handlers.clear(); return this; },
};

beforeEach(() => { mockSocket.emitWithAck.mockClear(); });

it('применяет оформление к истории нужного ковра и не откатывает его запоздавшим ответом', async () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  const timing = ['a', 'b'].map(venueId => ({
    venueId, boutId: 'live', at: Date.now() - 15000, overlay: true, delayMs: 8000, redScore: 2,
  }));
  let version = 1;
  jest.spyOn(api, 'get').mockImplementation(async () => ({
    serverTime: Date.now(), timing, timingVenueIds: ['a', 'b'], items: [],
    overlays: [{ venueId: 'a', assignmentVersion: version, delayMs: 8000, overlay: true }],
  }));
  function Current() {
    const { timelines } = usePublicScoreboard('cup');
    return <p>{JSON.stringify(Array.from(timelines.values()))}</p>;
  }
  const read = () => JSON.parse(String(tree.root.findByType('p').children[0]));
  const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(30); });
  const send = (eventId: string, assignmentVersion: number, overlay: boolean) => act(() => {
    handlers.get('overlay_update')?.({ eventId, venueId: 'a', assignmentVersion, overlay, delayMs: 10000 });
  });
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><Current /></QueryClientProvider>); });
    await flush();
    send('cup', 3, false);
    send('cup', 2, true);
    send('elsewhere', 4, true);
    await client.invalidateQueries({ queryKey: ['public-scoreboard', 'cup'] });
    await flush();
    expect(read()).toMatchObject([
      { history: [{ venueId: 'a', overlay: false, delayMs: 10000, redScore: 2 }], settings: { assignmentVersion: 3 } },
      { history: [{ venueId: 'b', overlay: true, delayMs: 8000, redScore: 2 }] },
    ]);
    version = 4;
    await client.invalidateQueries({ queryKey: ['public-scoreboard', 'cup'] });
    await flush();
    expect(read()[0].history).toMatchObject([{ overlay: true, delayMs: 8000 }]);
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

const live: ApiSchemas['PublicScoreboardBoutDto'] = {
  id: 'one', venueNumber: 1, revision: 1, redScore: 3, blueScore: 1, status: 'live',
  startedAt: '2026-12-15T10:00:00Z', endedAt: null, redLastName: 'Иванов', blueLastName: 'Петров', recentActions: [],
};
const url = '/v1/public/events/cup';

it('в открытом табло заменяет удалённую пару новой в конце очереди после правок в Студии', async () => {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  const waiting = (name: string) => ({
    ...live, id: name, redLastName: name, status: 'waiting' as const, startedAt: null, redScore: 0, blueScore: 0,
  });
  let rows = ['Иванов', 'Смирнов', 'Орлов', 'Соколов'].map(waiting);
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { title: 'Кубок' };
    if (path.startsWith(url + '/scoreboard/current')) return { items: rows.slice(0, 2), serverTime: Date.now(), timing: [] };
    if (path === url + '/scoreboard?limit=100') return { items: rows.slice(0, 2), nextCursor: 'next' };
    if (path === url + '/scoreboard?limit=100&cursor=next') return { items: rows.slice(2), nextCursor: null };
    throw new Error(path);
  });
  const visible = (name: string) => tree.root.findAll(node => node.children.includes(name)).length > 0;
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><PublicScoreboard eventId="cup" /></QueryClientProvider>); });
    await act(async () => { await jest.advanceTimersByTimeAsync(30); });
    expect(visible('Иванов')).toBe(true);
    expect(visible('Соколов')).toBe(true);
    rows = [...rows.slice(1), waiting('Фролов')];
    await act(async () => { await jest.advanceTimersByTimeAsync(60_100); });
    expect(visible('Иванов')).toBe(false);
    expect(visible('Соколов')).toBe(true);
    expect(visible('Фролов')).toBe(true);
  } finally {
    act(() => tree?.unmount());
    client.clear();
    environmentManager.setIsServer(() => true);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

it('после переподключения повторяет join и не откатывает итог от запоздалого события или снимка', async () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  let row = live;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { title: 'Кубок' };
    if (path.startsWith(url + '/scoreboard/current')) return { items: [row], serverTime: Date.now(), timing: [] };
    if (path === url + '/scoreboard?limit=100') return { items: [row], nextCursor: null };
    throw new Error(path);
  });
  const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(10); });
  const send = (event: string, data?: unknown) => act(() => handlers.get(event)?.(data));
  try {
    act(() => {
      tree = create(<QueryClientProvider client={client}><PublicScoreboard eventId="cup" /></QueryClientProvider>);
    });
    await flush();
    expect(tree.root.findByProps({ children: '3 : 1' })).toBeDefined();
    const tie = { ...live, eventId: 'cup', revision: 2, blueScore: 3, leader: 'blue' as const, redWarnings: 2 };
    send('bout_score', tie);
    expect(tree.root.findByProps({ children: 'Лидер · Петров' })).toBeDefined();
    expect(tree.root.findByProps({ children: '3 : 3' })).toBeDefined();
    send('bout_score', { ...tie, eventId: 'other', revision: 10, redScore: 10 });
    send('bout_score', { ...tie, revision: 1, leader: 'red' });
    expect(tree.root.findByProps({ children: 'Лидер · Петров' })).toBeDefined();
    expect(tree.root.findByProps({ children: '3 : 3' })).toBeDefined();

    send('disconnect');
    await flush();
    row = {
      ...tie, revision: 4, status: 'finished', endedAt: '2026-12-15T10:01:00Z',
      winner: 'red', victoryMethod: 'points', leader: 'red',
    };
    send('connect');
    await flush();
    expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
    expect(mockSocket.emitWithAck).toHaveBeenLastCalledWith('join', { eventId: 'cup', compact: true });
    const requests = jest.mocked(api.get).mock.calls.map(([path]) => path);
    expect(requests.filter(path => path.includes('scoreboard?limit='))).toHaveLength(1);
    expect(requests.some(path => path.includes('scoreboard/current?since='))).toBe(true);
    expect(tree.root.findByProps({ children: 'Победитель · Иванов' })).toBeDefined();
    expect(tree.root.findByProps({ children: 'По баллам' })).toBeDefined();
    send('bout_status', { ...tie, revision: 3 });
    row = live;
    await client.invalidateQueries({ queryKey: ['public-scoreboard', 'cup'] });
    await flush();
    expect(tree.root.findByProps({ children: 'Победитель · Иванов' })).toBeDefined();

    const quick = {
      ...live, id: 'quick', venueNumber: 2, eventId: 'cup', revision: 0,
      redLastName: null, blueLastName: '№17', redAthleteId: null, blueAthleteId: null,
    };
    send('bout_status', quick);
    expect(tree.root.findByProps({ children: 'Красный' })).toBeDefined();
    expect(tree.root.findByProps({ children: '№17' })).toBeDefined();
    send('bout_score', { ...quick, revision: 1, blueLastName: 'Орлов' });
    await flush();
    expect(tree.root.findByProps({ children: 'Орлов' })).toBeDefined();
    expect(tree.root.findAllByProps({ children: '№17' })).toHaveLength(0);
    expect(tree.root.findByProps({ children: 'Победитель · Иванов' })).toBeDefined();
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

it('сбрасывает судейские часы после перехода на ручной ввод, даже если сокет пропустил сброс', async () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  const row = { ...live, venueId: 'v' };
  const initial = {
    venueId: 'v', boutId: live.id, at: Date.now() - 3_000, period: 1,
    clock: { remainingMs: 120_000, mode: 'countdown', running: true },
  };
  let enabled = true;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { title: 'Кубок', venues: [{ id: 'v', number: 1, name: 'Ковёр A' }] };
    if (path === url + '/scoreboard?limit=100') return { items: [row], nextCursor: null };
    if (path.startsWith(url + '/scoreboard/current')) return {
      items: [row], serverTime: Date.now(), timing: enabled ? [initial] : [], timingVenueIds: enabled ? ['v'] : [],
    };
    throw new Error(path);
  });
  const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(20); });
  const send = (payload: object) => act(() => handlers.get('timing_update')?.({
    eventId: 'cup', ...initial, at: Date.now(), ...payload,
  }));
  try {
    act(() => { tree = create(<QueryClientProvider client={client}><PublicScoreboard eventId="cup" /></QueryClientProvider>); });
    await flush();
    expect(tree.root.findByType('h2').children).toContain('Ковёр A');
    expect(tree.root.findByType('time').children).toContain('01:57');
    const batch = {
      eventId: 'cup',
      points: [{ ...initial, at: Date.now(), period: 2 }],
      bouts: [{ ...row, revision: 3, redScore: 5 }, { ...row, id: 'two', venueId: 'v2', venueNumber: 2, redScore: 8 }],
    };
    act(() => handlers.get('bridge_update')?.({ ...batch, eventId: 'other' }));
    expect(tree.root.findAllByProps({ children: 'Период 2' })).toHaveLength(0);
    act(() => handlers.get('bridge_update')?.(batch));
    expect(tree.root.findByProps({ children: '5 : 1' })).toBeDefined();
    expect(tree.root.findByProps({ children: '8 : 1' })).toBeDefined();
    expect(tree.root.findByProps({ children: 'Период 2' })).toBeDefined();
    await flush();
    send({ boutId: null });
    expect(tree.root.findAllByType('time')).toHaveLength(0);
    send({ at: initial.at });
    expect(tree.root.findAllByType('time')).toHaveLength(0);
    await flush();
    send({ period: 3 });
    expect(tree.root.findByProps({ children: 'Период 3' })).toBeDefined();
    await flush();
    enabled = false;
    await client.invalidateQueries({ queryKey: ['public-scoreboard', 'cup'] });
    await flush();
    expect(tree.root.findAllByType('time')).toHaveLength(0);
    expect(tree.root.findByProps({ children: '5 : 1' })).toBeDefined();
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});
