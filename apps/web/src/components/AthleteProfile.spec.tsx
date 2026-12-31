import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import { AthleteProfile } from './AthleteProfile';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useRouter: () => ({}) }));
jest.mock('@phosphor-icons/react', () => ({ CaretLeft: 'svg', CaretRight: 'svg' }));

const athlete = {
  id: 'red', firstName: 'Игорь', lastName: 'Иванов', school: 'Север', birthYear: 2010,
  photoUrl: '/api/v1/public/events/cup/athletes/red/photo',
};
const bout = { id: 'one', eventId: 'cup', eventTitle: 'Кубок', status: 'waiting', venueNumber: 2, redAthlete: athlete };
const path = '/v1/public/events/cup/athletes/red';
let tree: ReactTestRenderer;
let client: QueryClient;

async function renderProfile() {
  client = new QueryClient();
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><AthleteProfile eventId="cup" athleteId="red" /></QueryClientProvider>);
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

it('показывает профиль без года рождения и открывает схватки из разных турниров по ID', async () => {
  const get = jest.spyOn(api, 'get')
    .mockResolvedValueOnce({ athlete, bouts: { items: [bout], nextCursor: 'a/b+' } })
    .mockResolvedValueOnce({ athlete, bouts: { items: [{ ...bout, id: 'two', eventId: 'other' }], nextCursor: null } });
  await renderProfile();
  expect(get).toHaveBeenCalledWith(path, expect.anything());
  expect(tree.root.findByType('main').props['aria-label']).toBe('Спортсмен');
  expect(tree.root.findByType('h1').children.join('')).toBe('Игорь Иванов');
  expect(tree.root.findByType('img').props.src).toBe(athlete.photoUrl);
  expect(tree.root.findByProps({ children: 'Красный угол' }).type).toBe('small');
  expect(tree.root.findByProps({ children: 'Север' })).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('2010');
  act(() => tree.root.findByType('button').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(get).toHaveBeenCalledWith(path + '?cursor=a%2Fb%2B', expect.anything());
  expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual([
    '/events/cup?feed=1', '/athletes/red', '/events/cup?boutId=one', '/events/other?boutId=two',
  ]);
  expect(tree.root.findAllByType('button')).toHaveLength(0);
});

it('показывает победителя при неявке без фиктивного счёта', async () => {
  const result = { ...bout, status: 'finished', redScore: 0, blueScore: 0, winner: 'red', victoryMethod: 'walkover' };
  jest.spyOn(api, 'get').mockResolvedValueOnce({ athlete, bouts: { items: [result], nextCursor: null } });
  await renderProfile();
  expect(tree.root.findByProps({ children: 'Неявка' })).toBeDefined();
  expect(tree.root.findByProps({ children: 'Победитель · Иванов' })).toBeDefined();
  expect(tree.root.findAllByProps({ children: '0 : 0' })).toHaveLength(0);
});

it('при отзыве публикации скрывает и уже загруженный профиль', async () => {
  jest.spyOn(api, 'get')
    .mockResolvedValueOnce({ athlete, bouts: { items: [bout], nextCursor: 'next' } })
    .mockRejectedValueOnce(new ApiRequestError(404, 'ATHLETE_NOT_FOUND', 'Спортсмен не найден'));
  await renderProfile();
  act(() => tree.root.findByType('button').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(tree.root.findByProps({ role: 'status' }).children).toEqual(['Профиль спортсмена недоступен.']);
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(tree.root.findAllByType('li')).toHaveLength(0);
});
