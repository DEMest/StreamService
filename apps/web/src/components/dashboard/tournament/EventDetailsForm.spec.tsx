import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { EventDetailsForm } from './EventDetailsForm';

jest.mock('next/dynamic', () => () => 'studio-map');

const event = {
  id: 'cup', title: 'Кубок', startsOn: '2026-12-19', endsOn: '2026-12-20', sport: 'Борьба',
  level: 'local', timeZone: 'Asia/Omsk', city: 'Омск', address: null, lat: null, lng: null,
  regionCode: null, posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null,
  venues: [], bouts: [],
};

describe('адрес площадки', () => {
  const place = { label: 'Спортивный зал, Омск', lat: 54.98, lng: 73.37 };
  const request = jest.spyOn(globalThis, 'fetch');
  let tree: ReactTestRenderer;
  const field = (name: string) => tree.root.findByProps({ name });
  const button = (text: string) => tree.root.findAllByType('button').find(b => b.children.includes(text))!;
  const search = () => button('Найти по адресу');
  function change(name: string, value: string) {
    act(() => field(name).props.onChange({ target: { value } }));
  }

  beforeEach(() => {
    request.mockReset();
    act(() => { tree = create(<EventDetailsForm event={{ ...event, lat: 54, lng: 73 }} save={jest.fn()} />); });
  });
  afterEach(() => act(() => tree.unmount()));
  afterAll(() => request.mockRestore());

  it('ищет только по кнопке, переносит точку только после выбора и оставляет ручную правку', async () => {
    expect(search().props.disabled).toBe(true);
    change('address', ' Спортивная, 1 & 2 ');
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json([place]));
    await act(async () => { await search().props.onClick(); });
    const url = new URL(String(request.mock.calls[0][0]), 'https://test.local');
    expect(url.pathname).toBe('/api/v1/org/geo/geocode');
    expect(url.searchParams.get('q')).toBe('Омск, Спортивная, 1 & 2');
    expect(field('lat').props.value).toBe('54');
    act(() => button(place.label).props.onClick());
    expect(field('lat').props.value).toBe('54.98');
    expect(field('lng').props.value).toBe('73.37');
    expect(tree.root.find(node => node.props.point != null).props.point).toEqual([54.98, 73.37]);
    change('address', 'Стадион');
    expect(JSON.stringify(tree.toJSON())).toContain('Адрес изменён');
    change('lng', '73.4');
    expect(field('lng').props.value).toBe('73.4');
    expect(JSON.stringify(tree.toJSON())).not.toContain('Адрес изменён');
  });

  it('отменяет поиск при правке города и игнорирует запоздалый ответ', async () => {
    change('address', 'Спортивная, 1');
    let resolve!: (response: Response) => void;
    request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    act(() => { void search().props.onClick(); });
    expect(search().props.disabled).toBe(true);
    change('city', 'Томск');
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => resolve(Response.json([place])));
    expect(button(place.label)).toBeUndefined();
    expect(field('lng').props.value).toBe('73');
  });

  it.each([[200, 'Ничего не найдено'], [429, 'Слишком много запросов'], [503, 'Поиск адресов недоступен']] as const)(
    'не теряет координаты при ответе %s без вариантов', async (status, message) => {
      change('address', 'Спортивная, 1');
      request.mockResolvedValueOnce(Response.json([], { status }));
      await act(async () => { await search().props.onClick(); });
      expect(JSON.stringify(tree.toJSON())).toContain(message);
      expect(field('lat').props.value).toBe('54');
      expect(field('lng').props.value).toBe('73');
      expect(search().props.disabled).toBe(false);
    },
  );
});

it('первичная разметка не зависит от списка часовых поясов сервера', () => {
  const zones = jest.spyOn(Intl, 'supportedValuesOf').mockReturnValue(['Asia/Novosibirsk']);
  try {
    const html = renderToStaticMarkup(<EventDetailsForm save={jest.fn()} />);
    expect(html).not.toContain('Asia/Novosibirsk');
    expect(zones).not.toHaveBeenCalled();
  } finally {
    zones.mockRestore();
  }
});

it.each([
  ['нового турнира', undefined, Intl.DateTimeFormat().resolvedOptions().timeZone],
  ['сохранённого турнира', event, event.timeZone],
] as const)('после открытия формы %s выбирает нужный пояс и допускает ручную правку', (_, tournament, expected) => {
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<EventDetailsForm event={tournament} save={jest.fn()} />); });
  try {
    const field = tree.root.findByProps({ name: 'timeZone' });
    expect(field.props.value).toBe(expected);
    expect(tree.root.findByType('datalist').findAllByType('option').length).toBeGreaterThan(0);
    act(() => field.props.onChange({ target: { value: 'Asia/Irkutsk' } }));
    expect(field.props.value).toBe('Asia/Irkutsk');
  } finally {
    act(() => tree.unmount());
  }
});
