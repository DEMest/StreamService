import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import { MapEventCard } from './MapEventCard';

jest.mock('next/link', () => 'a');
jest.mock('@phosphor-icons/react', () => ({ X: 'svg', Check: 'svg' }));
jest.mock('@/components/TournamentSubscription', () => ({ TournamentSubscription: 'subscription' }));

let tree: ReactTestRenderer;
let client: QueryClient;
const event = {
  title: 'Кубок', id: 'cup', status: 'waiting', isLive: false, level: 'regional', subscribed: false,
  sport: 'Борьба', city: 'Новосибирск', startsOn: '2026-12-19', endsOn: '2026-12-20', venues: [{}, {}],
};

async function openCard(world = false) {
  client = new QueryClient();
  await act(async () => {
    tree = create(
      <QueryClientProvider client={client}><MapEventCard world={world} eventId="cup" onClose={jest.fn()} /></QueryClientProvider>,
    );
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('показывает место, даты, число ковров и схваток, открывает эфир и ленту', async () => {
  jest.spyOn(api, 'get').mockResolvedValue({
    ...event, status: 'live', isLive: true, venues: [{ liveBout: { id: 'one' } }, { liveBout: null }],
  });
  await openCard();
  expect(api.get).toHaveBeenCalledWith('/v1/public/events/cup', expect.anything());
  expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual(['/events/cup/multiview', '/events/cup']);
  const text = tree.root.findAllByType('p').map(p => p.children.join('')).join(' ');
  expect(text).toContain('Региональный');
  expect(text).toContain('19–20 декабря 2026 г.');
  expect(text).toContain('Новосибирск');
  expect(text).toContain('Ковров 2 · Схваток в эфире 1');
  expect(tree.root.findAllByProps({ eventId: 'cup', subscribed: false })).toHaveLength(0);
});

it.each([false, true])('передаёт подписку (%s) предстоящего турнира общей кнопке', async subscribed => {
  jest.spyOn(api, 'get').mockResolvedValue({ ...event, subscribed });
  await openCard();
  expect(tree.root.findByProps({ eventId: 'cup', subscribed })).toBeDefined();
  expect(tree.root.findByType('a').props.href).toBe('/events/cup');
});

it('указывает городскую точность и возраст без вымышленного адреса', async () => {
  jest.spyOn(api, 'get').mockResolvedValue({
    ...event, catalog: {
      source: 'historical', marker: 'finished', cityLevel: true, disciplines: ['Вольная борьба'], ageGroups: ['U20'],
      liveCount: 0, recordingCount: 0,
    },
  });
  await openCard(true);
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('На карте показан город');
  expect(text).toContain('U20');
});

it('для завершённого турнира открывает только ленту', async () => {
  jest.spyOn(api, 'get').mockResolvedValue({ ...event, status: 'finished' });
  await openCard();
  expect(tree.root.findByType('a').props.href).toBe('/events/cup');
  expect(tree.root.findAllByProps({ eventId: 'cup', subscribed: false })).toHaveLength(0);
});

it('не даёт перейти к снятому с публикации турниру', async () => {
  jest.spyOn(api, 'get').mockRejectedValue(new ApiRequestError(404, 'EVENT_NOT_FOUND', 'Турнир не найден'));
  await openCard();
  expect(tree.root.findByProps({ role: 'status' }).children).toEqual(['Турнир недоступен.']);
  expect(tree.root.findAllByType('a')).toHaveLength(0);
});
