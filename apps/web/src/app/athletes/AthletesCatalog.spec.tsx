import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, ApiRequestError } from '@/lib/api';
import { AthleteCards } from '@/components/catalog/AthleteCards';
import AthletePage from './[athleteId]/page';
import { GlobalAthlete } from './[athleteId]/GlobalAthlete';

const mockParams = new URLSearchParams();
let mockDesktop = true;
jest.mock('@/components/catalog/useCatalog', () => ({ useCatalogDesktop: () => mockDesktop }));
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useSearchParams: () => mockParams }));
jest.mock('@phosphor-icons/react', () => ({
  PlayCircle: 'svg', ArrowLeft: 'svg', ArrowSquareOut: 'svg', CaretRight: 'svg', Medal: 'svg', ArrowsClockwise: 'svg',
}));

const athlete = {
  id: 'one', source: 'local', lastName: 'Иванов', firstName: 'Иван', country: 'Россия', countryCode: 'RU',
  sports: ['Борьба'], disciplines: ['Вольная борьба'], ageGroups: ['U17'], weightClasses: ['57 кг'], hasRecordings: true,
  rank: 6, school: 'Школа', birthYear: 2011,
};
const coverage = { enabled: ['local', 'uww'], unavailable: [] };
const profile = {
  athlete, coverage, localRecord: { wins: 3, losses: 1 }, internationalRecord: { wins: 1, losses: 2 },
  bouts: { items: [{ id: 'match', eventId: 'cup', eventTitle: 'Кубок', venueNumber: 1, status: 'waiting',
    redAthlete: athlete, weightClass: '57 кг' }], nextCursor: null },
  appearances: [
    { eventId: 'uww:1:cup', startsOn: '2024-01-03', title: 'Первенство', place: 2, matches: [] },
    { startsOn: '2023-01-03', title: 'Кубок мира', matches: [] },
  ],
};
let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const links = () => tree.root.findAllByType('a').map(link => link.props.href);
const text = () => JSON.stringify(tree.toJSON());

beforeEach(() => {
  mockDesktop = true;
  mockParams.delete('section');
  jest.useFakeTimers();
  client = new QueryClient();
  get.mockReset();
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function render(child: React.ReactElement) {
  await act(async () => { tree = create(<QueryClientProvider client={client}>{child}</QueryClientProvider>); });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
}

it.each(['uww%3A123%3Aexample', 'uww:123:example'])('запрашивает профиль %s с однократным кодированием', async athleteId => {
  get.mockResolvedValueOnce(profile);
  await render(<AthletePage params={{ athleteId }} />);
  expect(get).toHaveBeenCalledWith('/v1/public/athletes/uww%3A123%3Aexample', expect.anything());
});

it('применяет поиск и фильтры к каждой странице, оставляет одну карточку на id', async () => {
  get.mockResolvedValueOnce({ coverage, items: [athlete], nextCursor: 'a/b' })
    .mockResolvedValueOnce({ coverage, items: [athlete, { ...athlete, id: 'uww:2:person' }], nextCursor: null });
  await render(<AthleteCards filters={{ q: 'Ivanov', recordings: '1' }} />);
  expect(links()).toEqual(['/athletes/one']);
  expect(text()).toContain('Есть записи');
  expect(text()).toContain('Вольная борьба');
  expect(text()).not.toContain('2011');
  act(() => tree.root.findByType('button').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(get).toHaveBeenLastCalledWith('/v1/public/athletes?q=Ivanov&recordings=1&cursor=a%2Fb', expect.anything());
  expect(links()).toEqual(['/athletes/one', '/athletes/uww%3A2%3Aperson']);
});

it('сообщает об отказе источника при продолжении и сохраняет локальные карточки', async () => {
  get.mockResolvedValueOnce({ coverage, items: [athlete], nextCursor: 'next' })
    .mockResolvedValueOnce({ coverage: { ...coverage, unavailable: ['uww'] }, items: [], nextCursor: null });
  await render(<AthleteCards filters={{ q: 'Ivanov' }} />);
  expect(text()).not.toContain('временно недоступна');
  act(() => tree.root.findByType('button').props.onClick());
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
  expect(links()).toEqual(['/athletes/one']);
  expect(text()).toContain('Часть международных данных временно недоступна');
});

it('разделяет статистику, ведёт к схватке и турнирам, не объединяет неизвестный архив по названию', async () => {
  get.mockResolvedValueOnce(profile);
  await render(<GlobalAthlete athleteId="one" />);
  expect(links()).toEqual(expect.arrayContaining([
    '/events/cup', '/events/cup?boutId=match', '/events/uww%3A1%3Acup',
    '/events?' + new URLSearchParams({ q: 'Кубок мира', year: '2023' }),
  ]));
  expect(text()).toContain('3 победы');
  expect(text()).toContain('1 победа');
  expect(text()).toContain('История может быть неполной');
  expect(text()).not.toContain('2011');
});

it.each([true, false])('при смене вкладки оставляет только шапку того же профиля на десктопе (%s)', async desktop => {
  mockDesktop = desktop;
  get.mockResolvedValueOnce(profile).mockImplementation(() => new Promise(() => {}));
  await render(<GlobalAthlete athleteId="one" />);
  const header = tree.root.findByType('h1');
  const update = (id: string) => act(() => tree.update(
    <QueryClientProvider client={client}><GlobalAthlete athleteId={id} /></QueryClientProvider>,
  ));

  mockParams.set('section', 'recordings');
  update('one');
  expect(links()).not.toContain('/events/cup?boutId=match');
  if (desktop) {
    expect(tree.root.findByType('h1')).toBe(header);
    expect(text()).toContain('Загружаем схватки');
  } else expect(text()).toContain('Загружаем профиль');

  update('two');
  expect(text()).not.toContain('Иванов');
  expect(text()).toContain('Загружаем профиль');
});

it('по прямой ссылке запрашивает только записи и убирает результаты при отзыве публикации', async () => {
  mockParams.set('section', 'recordings');
  get.mockResolvedValueOnce(profile).mockRejectedValueOnce(new ApiRequestError(404, undefined, 'Скрыт'));
  await render(<GlobalAthlete athleteId="one" />);
  expect(get).toHaveBeenCalledWith('/v1/public/athletes/one?section=recordings', expect.anything());
  await act(async () => { await client.invalidateQueries(); await jest.advanceTimersByTimeAsync(5); });
  expect(text()).toContain('Профиль спортсмена недоступен');
  expect(text()).not.toContain('Иванов');
});

it('различает выключенный источник и пустой результат', async () => {
  get.mockResolvedValueOnce({ items: [], nextCursor: null, coverage: { ...coverage, enabled: ['local'] } });
  const reset = jest.fn();
  await render(<AthleteCards filters={{ source: 'uww' }} reset={reset} />);
  expect(text()).toContain('Этот раздел пока недоступен');
  act(() => tree.root.findByType('button').props.onClick());
  expect(reset).toHaveBeenCalledTimes(1);
});
