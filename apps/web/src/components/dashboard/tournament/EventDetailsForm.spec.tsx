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
  const save = jest.fn();
  let tree: ReactTestRenderer;
  const field = (name: string) => tree.root.findByProps({ name });
  const button = (text: string) => tree.root.findAllByType('button').find(b => b.children.includes(text))!;
  const search = () => button('Найти по адресу');
  const submitButton = () => tree.root.findByProps({ type: 'submit' });
  function change(name: string, value: string) {
    act(() => field(name).props.onChange({ target: { value } }));
  }
  async function submit(values: Record<string, string> = {}) {
    const data = new FormData();
    for (const [key, value] of Object.entries({ level: event.level, ...values })) data.set(key, value);
    const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
    try {
      await act(async () => { await tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }); });
    } finally {
      formData.mockRestore();
    }
  }

  beforeEach(() => {
    request.mockReset();
    save.mockReset();
    const saved = { ...event, address: 'Зал', lat: 54, lng: 73 };
    act(() => { tree = create(<EventDetailsForm event={saved} save={save} />); });
  });
  afterEach(() => act(() => tree.unmount()));
  afterAll(() => request.mockRestore());

  it('позволяет убрать точку и сохранить черновик без необязательных данных', async () => {
    act(() => button('Убрать точку').props.onClick());
    change('city', '');
    change('address', '');
    await submit({ level: '' });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      title: null, sport: null, level: null, city: null, address: null, lat: null, lng: null,
      startsOn: null, endsOn: null, plannedStartTime: null, plannedEndTime: null,
    }));
  });

  it('для одного дня не требует даты окончания и позволяет добавить диапазон', async () => {
    act(() => button('Убрать дату окончания').props.onClick());
    expect(tree.root.findAllByProps({ name: 'endsOn' })).toHaveLength(0);
    await submit({ startsOn: '2027-05-01', plannedStartTime: '14:00', timeZone: 'Asia/Omsk' });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      startsOn: '2027-05-01', endsOn: null, plannedStartTime: '14:00', plannedEndTime: null, timeZone: 'Asia/Omsk',
    }));
    act(() => button('Добавить дату окончания').props.onClick());
    expect(field('endsOn').props.required).toBeFalsy();
  });

  it('не отправляет неполную точку и время без пояса', async () => {
    change('lat', '');
    await submit();
    expect(save).not.toHaveBeenCalled();
    act(() => button('Убрать точку').props.onClick());
    await submit({ plannedEndTime: '18:00', timeZone: '' });
    expect(save).not.toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).toContain('часовой пояс');
  });

  it('не сохраняет новый адрес с прежней точкой без подтверждения', async () => {
    change('address', ' Зал ');
    expect(submitButton().props.disabled).toBe(false);
    change('address', 'Зал №1');
    expect(submitButton().props.disabled).toBe(true);
    await submit();
    expect(save).not.toHaveBeenCalled();

    act(() => button('Оставить прежнюю точку').props.onClick());
    expect(submitButton().props.disabled).toBe(false);
    await submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ address: 'Зал №1', lat: 54, lng: 73 }));
  });

  it('просит перепроверить точку при смене города даже без адреса', async () => {
    change('address', '');
    act(() => button('Оставить прежнюю точку').props.onClick());
    change('city', 'Томск');
    expect(submitButton().props.disabled).toBe(true);
    await submit();
    expect(save).not.toHaveBeenCalled();
    act(() => button('Убрать точку').props.onClick());
    await submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ city: 'Томск', address: null, lat: null, lng: null }));
  });

  it('после смены города требует повторной проверки и принимает точку с карты', async () => {
    change('address', 'Стадион');
    act(() => button('Оставить прежнюю точку').props.onClick());
    change('city', 'Томск');
    expect(submitButton().props.disabled).toBe(true);
    act(() => button('Выбрать точку на карте').props.onClick());
    act(() => tree.root.find(node => node.props.point != null).props.onPick([56.5, 85]));
    await submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ city: 'Томск', lat: 56.5, lng: 85 }));
  });

  it('ищет только по кнопке, переносит точку только после выбора и оставляет ручную правку', async () => {
    change('address', '');
    expect(search().props.disabled).toBe(true);
    change('address', ' Спортивная, 1 & 2 ');
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json([place]));
    await act(async () => { await search().props.onClick(); });
    const url = new URL(String(request.mock.calls[0][0]), 'https://test.local');
    expect(url.pathname).toBe('/api/v1/org/geo/geocode');
    expect(url.searchParams.get('q')).toBe('Омск, Спортивная, 1 & 2');
    expect(field('lat').props.value).toBe('54');
    expect(submitButton().props.disabled).toBe(true);
    act(() => button(place.label).props.onClick());
    expect(submitButton().props.disabled).toBe(false);
    expect(field('lat').props.value).toBe('54.98');
    expect(field('lng').props.value).toBe('73.37');
    expect(tree.root.find(node => node.props.point != null).props.point).toEqual([54.98, 73.37]);
    change('address', 'Стадион');
    expect(JSON.stringify(tree.toJSON())).toContain('Адрес изменён');
    change('lng', '73.4');
    expect(field('lng').props.value).toBe('73.4');
    expect(JSON.stringify(tree.toJSON())).not.toContain('Адрес изменён');
    await submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ address: 'Стадион', lat: 54.98, lng: 73.4 }));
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

it('показывает партнёра как необязательную отдельную форму', () => {
  const html = renderToStaticMarkup(<EventDetailsForm event={event} save={jest.fn()} refresh={jest.fn()} />);
  expect(html).toContain('Партнёр турнира · по желанию');
  const [details, partner] = html.split('</form>');
  expect(details).toContain('Сохранить событие и продолжить');
  expect(details).not.toContain('Текст о партнёре');
  expect(partner).toContain('Сохранить партнёра');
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
