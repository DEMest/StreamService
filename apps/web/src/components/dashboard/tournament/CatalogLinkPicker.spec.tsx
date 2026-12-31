import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { CatalogLinkPicker, fillEmpty, linkChange } from './CatalogLinkPicker';

jest.mock('next/link', () => 'a');
const candidate = {
  id: 'uww:1:name', externalRef: 'uww:1:name', source: 'uww', lastName: 'Иванов', firstName: 'Иван',
  country: 'Россия', countryCode: 'RU', disciplines: ['Вольная борьба'], ageGroups: ['U17'], weightClasses: ['57 кг'],
};
const coverage = { enabled: ['local', 'uww'], unavailable: [] };
let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const edit = jest.fn();
const prefill = jest.fn();
const field = () => tree.root.findAllByProps({ type: 'hidden' })[0];
const button = (label: string) => tree.root.findAllByType('button').find(node => node.children.includes(label))!;

beforeEach(() => {
  get.mockReset();
  edit.mockReset();
  prefill.mockReset();
  jest.useFakeTimers();
  client = new QueryClient();
  act(() => {
    tree = create(<QueryClientProvider client={client}>
      <CatalogLinkPicker kind="athlete" name="redRef" onEdit={edit} prefill={prefill} />
    </QueryClientProvider>);
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => get.mockRestore());

async function find() {
  act(() => button('Найти спортсмена').props.onClick());
  const input = tree.root.findByProps({ type: 'search' });
  act(() => input.props.onChange({ target: { value: 'Иван' } }));
  act(() => input.props.onChange({ target: { value: 'Иванов' } }));
  await act(async () => { await jest.advanceTimersByTimeAsync(349); });
  expect(get).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
}

it('находит международное совпадение, требует явного выбора и подтверждения', async () => {
  get.mockResolvedValueOnce({ coverage, items: [candidate], nextCursor: null });
  await find();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith(expect.stringContaining('source=uww'), expect.objectContaining({ signal: expect.anything() }));
  act(() => tree.root.findByProps({ children: 'Иванов Иван' }).parent!.props.onClick());
  expect(field()).toBeUndefined();
  expect(prefill).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(tree.root.findByType('a').props.href).toBe('/athletes/uww%3A1%3Aname');
  act(() => button('Подтвердить привязку').props.onClick({ currentTarget: { form: {} } }));
  expect(field().props.value).toBe(candidate.id);
  expect(prefill).toHaveBeenCalledWith({}, candidate);
  expect(edit).toHaveBeenCalledTimes(1);
  act(() => button('Отвязать').props.onClick());
  expect(field()).toBeUndefined();
});

it('не отправляет прежнюю привязку повторно и позволяет снять её без внешнего запроса', () => {
  act(() => tree.update(<QueryClientProvider client={client}>
    <CatalogLinkPicker key="saved" kind="athlete" name="redRef" initial={candidate.id} onEdit={edit} prefill={prefill} />
  </QueryClientProvider>));
  expect(field()).toBeUndefined();
  act(() => button('Отвязать').props.onClick());
  const data = new FormData();
  expect(linkChange(data, 'redRef')).toEqual({});
  data.set(field().props.name, field().props.value);
  expect(linkChange(data, 'redRef')).toEqual({ catalogRef: null });
  act(() => button('Отменить изменение связи').props.onClick());
  expect(field()).toBeUndefined();
  expect(get).not.toHaveBeenCalled();
});

it('даёт продолжить без связи при отключённой федерации', async () => {
  get.mockResolvedValueOnce({ coverage: { enabled: ['local'], unavailable: [] }, items: [], nextCursor: null });
  await find();
  expect(JSON.stringify(tree.toJSON())).toContain('поиск пока отключён');
  expect(field()).toBeUndefined();
  expect(edit).not.toHaveBeenCalled();
});

it('заполняет только пустые доступные поля и учитывает ограничения формы', () => {
  const values = {
    title: { value: 'Мой турнир' }, city: { value: '', maxLength: 4 }, sport: { value: '', disabled: true },
  };
  const form = { elements: { namedItem: (name: keyof typeof values) => values[name] } } as unknown as HTMLFormElement;
  expect(fillEmpty(form, 'title', 'Чемпионат')).toBe(false);
  expect(fillEmpty(form, 'city', 'Город')).toBe(true);
  expect(fillEmpty(form, 'sport', 'Борьба')).toBe(false);
  expect(values.title.value).toBe('Мой турнир');
  expect(values.city.value).toBe('Горо');
});
