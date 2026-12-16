import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, type ApiSchemas } from '@/lib/api';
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

const live: ApiSchemas['PublicScoreboardBoutDto'] = {
  id: 'one', venueNumber: 1, revision: 1, redScore: 3, blueScore: 1, status: 'live',
  startedAt: '2026-12-15T10:00:00Z', endedAt: null, redLastName: 'Иванов', blueLastName: 'Петров', recentActions: [],
};
const url = '/v1/public/events/cup';

it('после переподключения повторяет join и не откатывает итог от запоздалого события или снимка', async () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  let tree!: ReactTestRenderer;
  let row = live;
  jest.spyOn(api, 'get').mockImplementation(async path => {
    if (path === url) return { title: 'Кубок' };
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
    expect(mockSocket.emitWithAck).toHaveBeenLastCalledWith('join', { eventId: 'cup' });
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
