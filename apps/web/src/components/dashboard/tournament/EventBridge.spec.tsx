import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiSchemas } from '@/lib/api';
import { PluginContext } from '../assistant/StudioPluginTools';
import { EventBridge } from './EventBridge';

jest.mock('next/link', () => 'a');

const event = {
  id: 'cup', title: 'Кубок', startsOn: '2026-12-15', endsOn: '2026-12-15', sport: 'Борьба',
  level: 'local', timeZone: 'Asia/Novosibirsk', city: 'Новосибирск', address: null, lat: null, lng: null,
  regionCode: null, posterUrl: null, partner: null, publishedAt: null, startedAt: null, endedAt: null,
  venues: [{ id: 'mat', number: 1, name: null, streamId: 'live', quad: 2 }],
  bouts: [],
} satisfies ApiSchemas['StudioTournamentDto'];

const path = '/api/v1/org/events/cup/bridge';
const now = Date.parse('2026-12-15T10:15:00Z');
const venue = {
  id: 'mat', number: 1, name: null, assignmentVersion: 3, source: 'manual', matId: 'A', delayMs: 8000, overlay: true,
  preview: {
    at: now, fightId: 'f', number: 124, redLastName: 'Кленов', blueLastName: 'Дубов', redScore: 4, blueScore: 2, period: 2,
    clock: { remainingMs: 94000, running: true, mode: 'countdown' },
  },
};
const connected = {
  paired: true, lastSeen: now, arenaOnline: true, arenaEventId: 'arena',
  events: [{ id: 'arena', name: 'Чемпионат' }], mats: [{ id: 'A', name: 'Ковёр A' }],
  venues: [venue], importVersion: 1, imported: 0,
};

const request = jest.spyOn(globalThis, 'fetch');
let tree: ReactTestRenderer;
let client: QueryClient;
let status = connected;
const originalWindow = global.window;
const button = (label: string) => tree.root.findAllByType('button').find(node => node.children.includes(label))!;
const form = () => tree.root.findByType('form');
const submit = () => form().props.onSubmit({ preventDefault() {} });
const source = () => form().findAllByType('select')[1];
const content = () => JSON.stringify(tree.toJSON());
const advance = async (ms = 10) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
async function update() {
  await client.invalidateQueries({ queryKey: ['studio-bridge', 'cup'] });
  await advance();
}

beforeEach(async () => {
  jest.useFakeTimers({ now });
  status = connected;
  request.mockReset().mockImplementation(async (url, opts) => {
    if (url === path && !opts?.method) return Response.json(status);
    if (url === path + '/code') return Response.json({ code: 'A123456789BC', expiresAt: now + 5000 });
    if (url === '/api/v1/org/streams') return Response.json([{ id: 'live', name: 'Зал', isPublic: true, isLive: true }]);
    return Response.json({ ok: true });
  });
  client = new QueryClient();
  act(() => {
    tree = create(<QueryClientProvider client={client}><EventBridge event={event} editVenues={jest.fn()} refresh={jest.fn()} /></QueryClientProvider>);
  });
  // Список каналов нужен только после проверки подписки на табло.
  await advance();
  await advance();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
  global.window = originalWindow;
});
afterAll(() => request.mockRestore());

it('показывает предпросмотр без записи и не даёт включить задержавшийся источник', async () => {
  expect(content()).toContain('Предпросмотр');
  expect(content()).toContain('Кленов');
  expect(content()).toContain('Зал · четверть 2 · в эфире');
  expect(content()).toContain('01:34');
  await advance(2000);
  expect(content()).toContain('01:32');
  await advance(20000);
  expect(content()).toContain('Данные задерживаются');
  expect(source().findByProps({ value: 'uww' }).props.disabled).toBe(true);
  expect(source().findByProps({ value: 'secretary' }).props.disabled).toBe(true);
  expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

it('спрашивает подтверждение и привязывает источник к текущей версии назначения', async () => {
  const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  global.window = { confirm } as unknown as Window & typeof globalThis;
  act(() => source().props.onChange({ target: { value: 'uww' } }));
  act(() => form().findByProps({ type: 'number' }).props.onChange({ target: { value: '5.25' } }));
  act(() => form().findByProps({ type: 'checkbox' }).props.onChange({ target: { checked: false } }));
  expect(button('Включить публикацию').props.disabled).toBe(false);
  act(submit);
  expect(request.mock.calls.some(([url]) => url === path + '/venue')).toBe(false);
  act(submit);
  await advance();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith(path + '/venue', expect.objectContaining({ method: 'POST', body: JSON.stringify({
    venueId: 'mat', assignmentVersion: 3, matId: 'A', source: 'uww', delayMs: 5250, overlay: false,
  }) }));
});

it('передаёт дизайн и картинку только выбранного ковра одной операцией', async () => {
  const second = { ...venue, id: 'second', number: 2, matId: 'B' };
  status = { ...connected, venues: [venue, second] };
  await update();
  const [a, b] = tree.root.findAllByType('form');
  act(() => button('Своё').props.onClick());
  act(() => a.findByProps({ maxLength: 32 }).props.onChange({ target: { value: '  Кубок  ' } }));
  act(() => a.findByProps({ type: 'range' }).props.onChange({ target: { value: '120' } }));
  act(() => a.findAllByType('select')[2].props.onChange({ target: { value: 'bottom-left' } }));
  const logo = new File(['image'], 'logo.png', { type: 'image/png' });
  act(() => a.findAllByProps({ type: 'file' })[0].props.onChange({ target: { files: [logo] } }));
  expect(b.findByProps({ type: 'submit' }).props.disabled).toBe(true);
  act(() => a.props.onSubmit({ preventDefault() {} }));
  await advance();
  const [, options] = request.mock.calls.find(([url]) => url === path + '/venue/graphics')!;
  const data = options!.body as FormData;
  expect(data.get('logo')).toBe(logo);
  expect(data.get('background')).toBeNull();
  expect(JSON.parse(String(data.get('settings')))).toMatchObject({
    venueId: 'mat', assignmentVersion: 3, source: 'manual', overlay: true,
    overlayStyle: { scale: 120, caption: 'Кубок', position: 'bottom-left' },
  });
});

it('проверяет адрес до встраивания и позволяет вернуться к базовому оформлению', async () => {
  act(() => button('По ссылке').props.onClick());
  const url = form().findByProps({ inputMode: 'url' });
  expect(url.props.value).toBe('/overlays/score.html');
  act(() => url.props.onChange({ target: { value: 'http://localhost:9000/' } }));
  expect(button('Проверить шаблон').props.disabled).toBe(true);
  expect(button('Сохранить настройки').props.disabled).toBe(true);
  act(submit);
  expect(request.mock.calls.some(([url]) => url === path + '/venue')).toBe(false);
  act(() => button('Базовое').props.onClick());
  act(submit);
  await advance();
  const [, options] = request.mock.calls.find(([url]) => url === path + '/venue')!;
  expect(JSON.parse(String(options?.body))).toMatchObject({ venueId: 'mat', overlay: true, overlayStyle: null });
});

it('разрешает выключить UWWTiming после потери связи и не переходит на ручной ввод автоматически', async () => {
  status = { ...connected, lastSeen: now - 60_000, venues: [{ ...venue, source: 'uww', assignmentVersion: 4 }] };
  await update();
  expect(content()).toContain('Связь прервана');
  expect(source().props.value).toBe('uww');
  global.window = { confirm: () => true } as unknown as Window & typeof globalThis;
  act(() => source().props.onChange({ target: { value: 'manual' } }));
  expect(button('Отключить публикацию').props.disabled).toBe(false);
  act(submit);
  await advance();
  const [, options] = request.mock.calls.find(([url]) => url === path + '/venue')!;
  expect(JSON.parse(String(options?.body))).toMatchObject({ venueId: 'mat', source: 'manual', assignmentVersion: 4 });
});

it('убирает код сопряжения по истечении срока действия', async () => {
  status = { ...connected, paired: false, venues: [] };
  await update();
  act(() => button('Создать одноразовый код').props.onClick());
  await advance();
  expect(content()).toContain('A123456789BC');
  await advance(5100);
  expect(content()).not.toContain('A123456789BC');
});

it('после закрытия вкладки позволяет отозвать старый код без повторной выдачи', async () => {
  status = { ...connected, paired: false, venues: [] };
  await update();
  global.window = { confirm: () => true } as unknown as Window & typeof globalThis;
  await act(async () => { await button('Отозвать прежний код и доступ').props.onClick(); });
  await advance();
  expect(request).toHaveBeenCalledWith(path + '/revoke', expect.objectContaining({ method: 'POST' }));
  expect(request.mock.calls.some(([url]) => url === path + '/code')).toBe(false);
});

it('не публикует данные до импорта и оставляет решение о включении за оператором', async () => {
  status = { ...connected, importVersion: 0 };
  await update();
  expect(source().findByProps({ value: 'uww' }).props.disabled).toBe(true);
  status = { ...connected, imported: 8 };
  act(() => button('Импортировать расписание').props.onClick());
  await advance();
  expect(source().findByProps({ value: 'uww' }).props.disabled).toBe(false);
  expect(request).toHaveBeenCalledWith(path + '/import', expect.objectContaining({ method: 'POST' }));
  expect(request.mock.calls.some(([url]) => url === path + '/venue')).toBe(false);
});

it('без подписки убирает даже закешированное превью, оставляет ручной ввод и отзыв Bridge', async () => {
  expect(content()).toContain('Кленов');
  status = { ...connected, subscriptionRequired: true, canRevoke: true } as typeof connected;
  await update();
  expect(content()).not.toContain('Кленов');
  expect(content()).not.toContain('Создать одноразовый код');
  expect(content()).not.toContain('Импортировать расписание');
  expect(content()).toContain('Борцовское табло');
  expect(content()).toContain('UWW Arena');
  expect(content()).toContain('Базовое табло');
  expect(content()).toContain('Отозвать доступ');
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});

it('даёт купить общий доступ прямо на шаге интеграции, с возвратом в этот турнир', async () => {
  const assign = jest.fn();
  global.window = { location: { assign, hash: '' } } as unknown as Window & typeof globalThis;
  const checkout = '/api/v1/org/test-payments';
  request.mockImplementation(async url => {
    if (url === path) return Response.json({ ...connected, subscriptionRequired: true, canRevoke: false });
    if (url === checkout + '/check') return Response.json({
      plans: [{ id: 'secretary-month', product: 'secretary', days: 30, amountRub: 499 }],
      products: [{ product: 'secretary', status: 'available' }],
    });
    if (url === checkout) return Response.json({ confirmationUrl: 'https://yoomoney.ru/checkout/payments/test' });
    return Response.json([]);
  });
  act(() => tree.update(<QueryClientProvider client={client}>
    <PluginContext.Provider value={{ shop: { orgId: 'club', organization: 'Орг' }, open: false, show: jest.fn() }}>
      <EventBridge event={event} editVenues={jest.fn()} refresh={jest.fn()} />
    </PluginContext.Provider>
  </QueryClientProvider>));
  await update();
  await advance();
  expect(content()).toContain('Греко-римская борьба');
  expect(content()).toContain('UWWTiming');
  act(() => button('Купить за 499 ₽').props.onClick());
  expect(content()).toContain('30 дней');
  expect(content()).toContain('Все турниры');
  expect(content()).toContain('Деньги не спишутся');
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
  act(() => button('Перейти в ЮKassa').props.onClick());
  await advance();
  const body = request.mock.calls.find(([url]) => url === checkout)?.[1]?.body;
  expect(JSON.parse(String(body))).toEqual({
    product: 'secretary', expectedOrgId: 'club', planId: 'secretary-month', eventId: 'cup', entry: 'integration',
  });
  expect(assign).toHaveBeenCalledWith('https://yoomoney.ru/checkout/payments/test');
});

it('после возврата показывает оплаченный срок табло и позволяет открыть следующее продление без нового заказа', async () => {
  const replaceState = jest.fn();
  global.window = { location: { hash: '#board-payment', pathname: '/dashboard/events/cup', search: '?step=4' },
    history: { replaceState } } as unknown as Window & typeof globalThis;
  const checkout = '/api/v1/org/test-payments';
  request.mockImplementation(async url => {
    if (url === path) return Response.json(connected);
    if (url === checkout + '/check') return Response.json({
      plans: [{ id: 'secretary-month', product: 'secretary', days: 30, amountRub: 499 }],
      products: [{ product: 'secretary', status: 'succeeded', validUntil: '2027-02-26T00:00:00.000Z' }],
    });
    return Response.json([]);
  });
  act(() => tree.update(<QueryClientProvider client={client}>
    <PluginContext.Provider value={{ shop: { orgId: 'club' }, open: false, show: jest.fn() }}>
      <EventBridge event={event} editVenues={jest.fn()} refresh={jest.fn()} />
    </PluginContext.Provider>
  </QueryClientProvider>));
  await advance();
  expect(replaceState).toHaveBeenCalledWith(undefined, '', '/dashboard/events/cup?step=4');
  expect(content()).toContain('Оплата подтверждена');
  expect(content()).toContain('25.02.2027');
  expect(content()).toContain('Предпросмотр');
  act(() => button('Скрыть тариф').props.onClick());
  act(() => button('Продлить табло').props.onClick());
  await advance();
  expect(content()).toContain('27.03.2027');
  expect(content()).toContain('Продлить за 499 ₽');
  expect(request.mock.calls.some(([url]) => url === checkout)).toBe(false);
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});
