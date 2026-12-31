import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { StudioPlugins } from './StudioPlugins';
import { StudioPluginTools } from './StudioPluginTools';
import { useStudioDraft } from './StudioAssistantContext';

const mockPush = jest.fn();
let mockPath: string;
let mockUser: Partial<ApiSchemas['CurrentUserDto']>;
jest.mock('@/hooks/useMe', () => ({ useMe: () => mockUser }));
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({ push: mockPush }) }));

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const remove = jest.spyOn(api, 'delete');
const confirm = jest.fn();
const apiUrl = '/v1/org/events/assistant';
const sessions = apiUrl + '/chat/sessions';
const empty = { orgId: 'club', sessionId: 'one', version: 0, messages: [] };
let items: ApiSchemas['StudioChatSessionDto'][];
let client: QueryClient;
let tree: ReactTestRenderer;
let history: ApiSchemas['StudioChatDto'];

function Editor({ dirty, editable }: { dirty: boolean; editable: boolean }) {
  useStudioDraft({ id: 'cup', title: 'Кубок', editable, dirty, busy: false });
  return <h1>Кубок</h1>;
}

const layout = (dirty = false, editable = true) => <QueryClientProvider client={client}>
  <StudioPlugins><StudioPluginTools />{mockPath === '/dashboard/events/cup'
    ? <Editor dirty={dirty} editable={editable} /> : <h1>Студия</h1>}</StudioPlugins>
</QueryClientProvider>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Object.assign(globalThis, { window: { confirm } });
  client = new QueryClient();
  mockUser = { role: 'org_admin', orgId: 'club', orgSlug: 'arena' };
  mockPath = '/dashboard';
  history = empty;
  items = [{ id: 'one', version: 0, name: 'Открытый чат', updatedAt: '2026-12-16T04:30:00Z' }];
  get.mockReset().mockImplementation(async path => {
    if (path === apiUrl + '/status') return { enabled: true };
    if (path === sessions) return items;
    if (path === sessions + '/one') return history;
    if (path === sessions + '/two') return { ...empty, sessionId: 'two', streamId: 'north',
      streamName: 'Север', version: 2, topic: 'recording', messages: [{ role: 'user', content: 'Второй вопрос' }] };
    if (path === '/v1/org/streams') return [{ id: 'north', name: 'Север', slug: 'north' }];
    throw new Error(path);
  });
  post.mockReset();
  remove.mockReset();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  for (const key of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, key);
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(30); });
const text = () => JSON.stringify(tree.toJSON());
const toggle = 'Открыть ИИ-помощника';
const field = () => tree.root.findByType('textarea');
const type = (value: string) => act(() => field().props.onChange({ target: { value } }));
const submit = () => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });

async function render(open = true) {
  act(() => { tree = create(layout()); });
  await advance();
  if (open) {
    act(() => tree.root.findByProps({ 'aria-label': toggle }).props.onClick());
    await advance();
    await advance();
  }
}

it('после перехода закрытие панели возвращает странице всю ширину', async () => {
  await render();
  const workspace = () => tree.root.findByProps({ className: 'studio-workspace' });
  expect(workspace().props['data-assistant-open']).toBe(true);
  const panel = tree.root.findByType('dialog');
  expect(panel.props.id).toBeTruthy();
  expect(tree.root.findByProps({ 'aria-label': toggle }).props['aria-controls']).toBe(panel.props.id);
  const notice = field().props['aria-describedby'];
  expect(notice).toBeTruthy();
  expect(panel.findByProps({ id: notice }).children.join('')).toContain('Не отправляйте пароли');
  mockPath = '/dashboard/events';
  act(() => tree.update(layout()));
  act(() => tree.root.findByProps({ 'aria-label': 'Свернуть ИИ-помощника' }).props.onClick());
  expect(workspace().props['data-assistant-open']).toBeUndefined();
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
  expect(tree.root.findByProps({ 'aria-label': toggle }).props['aria-expanded']).toBe(false);
  expect(tree.root.findByProps({ 'aria-label': toggle }).props['aria-controls']).toBeUndefined();
});

it('не закрывает повторно открытый чат при завершении старого перехода', async () => {
  Object.assign(globalThis, { document: { body: { style: {} } }, HTMLElement: EventTarget });
  Object.assign(window, { matchMedia: () => Object.assign(new EventTarget(), { matches: true }) });
  let finish!: () => void;
  const panel = {
    inert: false, show: jest.fn(), close: jest.fn(),
    getAnimations: () => [{ transitionProperty: 'right', finished: new Promise<void>(resolve => { finish = resolve; }) }],
  };
  act(() => { tree = create(layout(), { createNodeMock: node => node.type === 'dialog' ? panel : null }); });
  await advance();
  click(toggle);
  click('Свернуть ИИ-помощника');
  expect(panel.inert).toBe(true);
  click(toggle);
  await act(async () => finish());
  expect(panel.inert).toBe(false);
  expect(tree.root.findByType('dialog')).toBeDefined();
  click('Свернуть ИИ-помощника');
  expect(tree.root.findAllByType('dialog')).toHaveLength(1);
  await act(async () => finish());
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
});

it('оставляет звёздочку и закрытый пример без запросов истории и оплаты для обычной организации', async () => {
  get.mockResolvedValueOnce({ enabled: false });
  await render();
  expect(text()).toContain(toggle);
  expect(text()).toContain('Пример диалога');
  expect(field().props.disabled).toBe(true);
  expect(text()).toContain('Обсудить подключение');
  expect(text()).not.toContain('ЮKassa');
  expect(text()).not.toContain('Открыть борцовское табло');
  expect(get).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
});

it('не запрашивает доступ у личного аккаунта на пульте', async () => {
  mockUser = { role: 'account' };
  mockPath = '/dashboard/events/cup/secretary';
  await render(false);
  expect(text()).not.toContain(toggle);
  expect(get).not.toHaveBeenCalled();
});

it('отвечает до создания турнира и сохраняет вопрос, ответ и набранный текст при переходе', async () => {
  await render();
  expect(post).not.toHaveBeenCalled();
  expect(text()).not.toMatch(/DeepSeek/i);
  const prompt = 'Как подключить OBS?';
  type(prompt);
  post.mockResolvedValueOnce({ ...empty, version: 1, action: 'reply', topic: 'broadcast',
    messages: [{ role: 'user', content: prompt }, { role: 'assistant', content: 'Откройте канал' }] });
  act(() => { submit(); submit(); });
  await advance();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(sessions + '/one', {
    expectedOrgId: 'club', section: 'studio', version: 0, prompt, timeZone: expect.any(String),
  });
  expect(mockPush).not.toHaveBeenCalled();
  expect(text()).toContain('/dashboard#channels');
  type('ещё вопрос');
  mockPath = '/dashboard/events';
  act(() => tree.update(layout()));
  expect(text()).toContain('Откройте канал');
  expect(field().props.value).toBe('ещё вопрос');
  expect(get).toHaveBeenCalledTimes(3);
});

it('открывает новый черновик, не закрывая диалог, и не теряет текст после ошибки', async () => {
  await render();
  const prompt = 'Создай Кубок';
  type(prompt);
  post.mockRejectedValueOnce(new Error('Ошибка отправки'));
  act(submit);
  await advance();
  expect(text()).toContain('Ошибка отправки');
  expect(field().props.value).toBe(prompt);
  post.mockResolvedValueOnce({ ...empty, action: 'create', eventId: 'cup', title: 'Кубок', version: 1,
    messages: [{ role: 'user', content: prompt }, { role: 'assistant', content: 'Сколько ковров?' }] });
  act(submit);
  await advance();
  expect(mockPush).toHaveBeenCalledWith('/dashboard/events/cup?step=1');
  mockPath = '/dashboard/events/cup';
  act(() => tree.update(layout()));
  expect(text()).toContain('Сколько ковров?');
  expect(field().props.value).toBe('');
});

it('подтверждает показанный список для связанного черновика и ведёт к схваткам', async () => {
  history = { ...empty, eventId: 'cup', version: 3, topic: 'bouts', canConfirmBouts: true,
    messages: [{ role: 'assistant', content: 'Ковёр 1 · синий 1 · красный 2' }] };
  await render();
  const confirmBouts = () => tree.root.findAllByType('button').find(node => node.children.includes('Добавить схватки'))!;
  expect(confirmBouts().props.disabled).toBe(false);
  type('Поправка');
  expect(confirmBouts().props.disabled).toBe(true);
  type('');
  post.mockResolvedValueOnce({ ...history, canConfirmBouts: undefined, version: 4, action: 'update' });
  act(() => confirmBouts().props.onClick());
  await advance();
  expect(post).toHaveBeenCalledWith(sessions + '/one', expect.objectContaining({
    prompt: 'Добавить схватки', eventId: 'cup', version: 3,
  }));
  expect(confirmBouts()).toBeUndefined();
  expect(text()).toContain('/dashboard/events/cup?step=3');
});

it('защищает ручные правки связанного черновика', async () => {
  history = { ...empty, eventId: 'cup', version: 3 };
  mockPath = '/dashboard/events/cup';
  await render();
  act(() => tree.update(layout(true)));
  type('Добавь два ковра');
  confirm.mockReturnValueOnce(false);
  act(submit);
  expect(post).not.toHaveBeenCalled();
  confirm.mockReturnValueOnce(true);
  post.mockResolvedValueOnce({ ...history, action: 'update', eventId: 'cup', version: 4 });
  act(submit);
  await advance();
  expect(post).toHaveBeenCalledWith(sessions + '/one', expect.objectContaining({ eventId: 'cup', version: 3 }));
  expect(mockPush).not.toHaveBeenCalled();
});

it('у опубликованного турнира даёт справку без доступа к старому черновику', async () => {
  history = { ...empty, eventId: 'old' };
  mockPath = '/dashboard/events/cup';
  await render();
  act(() => tree.update(layout(false, false)));
  type('Как подключить табло?');
  post.mockResolvedValueOnce({ ...empty, action: 'reply', topic: 'scoreboard', version: 1 });
  act(submit);
  await advance();
  expect(post.mock.calls[0][1]).not.toHaveProperty('eventId');
  expect(text()).toContain('/dashboard/scoreboard?eventId=cup');
});

it('убирает чат при отзыве доступа, включая уже загруженную историю', async () => {
  history = { ...empty, messages: [{ role: 'assistant', content: 'Текст для клуба' }] };
  await render();
  expect(text()).toContain('Текст для клуба');
  type('продолжай');
  post.mockRejectedValueOnce(new ApiRequestError(403, undefined, 'Доступ отозван'));
  act(submit);
  await advance();
  expect(text()).not.toContain('Текст для клуба');
  expect(text()).toContain(toggle);
  expect(field().props.disabled).toBe(true);
});

it('не открывает другой турнир поверх страницы, на которую организатор уже перешёл', async () => {
  await render();
  let resolve!: (value: ApiSchemas['StudioChatDto']) => void;
  post.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  type('Создай турнир');
  act(submit);
  mockPath = '/dashboard/scoreboard';
  act(() => tree.update(layout()));
  await act(async () => resolve({ ...empty, version: 1, action: 'create', eventId: 'cup' }));
  await advance();
  expect(mockPush).not.toHaveBeenCalled();
  expect(text()).toContain('/dashboard/events/cup?step=1');
});

const click = (name: string) => act(() => {
  const button = tree.root.findAllByType('button').find(b => b.props['aria-label'] === name
    || (!b.props['aria-label'] && b.findAll(n => n.children.includes(name)).length));
  if (!button) throw new Error('Нет кнопки ' + name);
  button.props.onClick();
});

it('открывает пустую беседу без платного запроса и передаёт только новый контекст при отправке', async () => {
  history = { ...empty, eventId: 'cup', messages: [{ role: 'user', content: 'Первый вопрос' }] };
  await render();
  expect(text()).toContain('Первый вопрос');
  click('Новый чат');
  await advance();
  expect(text()).not.toContain('Первый вопрос');
  expect(post).not.toHaveBeenCalled();
  type('Новый вопрос');
  const next = { ...empty, sessionId: 'new-id' };
  post.mockResolvedValueOnce(next).mockResolvedValueOnce({ ...next, action: 'reply', version: 1 });
  act(submit);
  await advance();
  expect(post).toHaveBeenNthCalledWith(1, sessions, { expectedOrgId: 'club' });
  expect(post).toHaveBeenNthCalledWith(2, sessions + '/new-id', {
    expectedOrgId: 'club', version: 0, section: 'studio', prompt: 'Новый вопрос', timeZone: expect.any(String),
  });
});

it('возвращает текст своего чата, держит ссылку на его канал и удаляет только после подтверждения', async () => {
  items.push({ id: 'two', name: 'Северный чат', streamId: 'north', version: 2, updatedAt: '2026-12-16T02:00:00Z' });
  history = { ...empty, messages: [{ role: 'user', content: 'Первый вопрос' }] };
  mockPath = '/dashboard/streams/south';
  await render();
  type('Мой черновик');
  click('Чаты');
  await advance();
  click('Северный чат');
  await advance();
  expect(text()).not.toContain('Первый вопрос');
  expect(text()).toContain('Второй вопрос');
  expect(field().props.value).toBe('');
  expect(text()).toContain('/dashboard/streams/north#broadcast');
  click('Чаты');
  await advance();
  click('Удалить чат Северный чат');
  click('Отмена');
  expect(remove).not.toHaveBeenCalled();
  click('Удалить чат Северный чат');
  items = items.slice(0, 1);
  remove.mockResolvedValueOnce(undefined);
  click('Удалить');
  await advance();
  expect(remove).toHaveBeenCalledWith(sessions + '/two?version=2&expectedOrgId=club');
  expect(text()).not.toContain('Северный чат');
  click('Открытый чат');
  await advance();
  expect(field().props.value).toBe('Мой черновик');
  expect(text()).toContain('Первый вопрос');
});

it('после ошибки первой отправки использует тот же чат выбранного канала', async () => {
  items = [];
  await render();
  type('Как подключить OBS?');
  click('Выбрать канал');
  await advance();
  click('Север');
  expect(post).not.toHaveBeenCalled();
  expect(field().props.value).toBe('Как подключить OBS?');
  expect(field().props.placeholder).toContain('канал');
  expect(text()).not.toContain('Создать турнир');
  const created = { ...empty, streamId: 'north', streamName: 'Север' };
  post.mockResolvedValueOnce(created).mockRejectedValueOnce(new Error('Ошибка отправки'));
  act(submit);
  await advance();
  expect(post).toHaveBeenNthCalledWith(1, sessions, { expectedOrgId: 'club', streamId: 'north' });
  expect(field().props.value).toBe('Как подключить OBS?');
  expect(text()).toContain('Ошибка отправки');
  post.mockResolvedValueOnce({ ...created, version: 1, action: 'reply', topic: 'broadcast' });
  act(submit);
  await advance();
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
  expect(text()).toContain('/dashboard/streams/north#broadcast');
});

it('открытие другого черновика не переадресует изменения ни одному из них', async () => {
  history = { ...empty, eventId: 'old', title: 'Прежний кубок' };
  mockPath = '/dashboard/events/cup';
  await render();
  type('Добавь два ковра');
  post.mockResolvedValueOnce({ ...history, action: 'reply', version: 1 });
  act(submit);
  await advance();
  expect(post.mock.calls[0][1]).not.toHaveProperty('eventId');
  expect(text()).toContain('/dashboard/events/old?step=1');
  click('Новый чат');
  click('Выбрать канал или турнир');
  await advance();
  click('Кубок');
  type('Поменяй город на Томск');
  const second = { ...empty, sessionId: 'two', eventId: 'cup' };
  post.mockResolvedValueOnce(second).mockResolvedValueOnce({ ...second, action: 'update', version: 1 });
  act(submit);
  await advance();
  expect(post).toHaveBeenNthCalledWith(2, sessions, { expectedOrgId: 'club', eventId: 'cup' });
  expect(post).toHaveBeenNthCalledWith(3, sessions + '/two', expect.objectContaining({ eventId: 'cup' }));
});

it('при конфликте удаления перечитывает список и повторно просит подтверждение для новой версии', async () => {
  await render();
  click('Чаты');
  await advance();
  click('Удалить чат Открытый чат');
  items = [{ ...items[0], version: 3 }];
  remove.mockRejectedValueOnce(new ApiRequestError(409, undefined, 'Чат изменился'));
  click('Удалить');
  await advance();
  expect(text()).toContain('Чат изменился');
  expect(text()).not.toContain('Отмена');
  expect(remove).toHaveBeenCalledTimes(1);
  click('Удалить чат Открытый чат');
  items = [];
  remove.mockResolvedValueOnce(undefined);
  click('Удалить');
  await advance();
  expect(remove).toHaveBeenLastCalledWith(sessions + '/one?version=3&expectedOrgId=club');
  click('Назад к диалогу');
  expect(field().props.value).toBe('');
  expect(text()).not.toContain('Открытый чат');
});

it('можно повторить загрузку списка, не обращаясь к модели', async () => {
  await render();
  get.mockRejectedValueOnce(new Error('Ошибка чтения'));
  click('Чаты');
  await advance();
  expect(text()).toContain('Ошибка чтения');
  click('Обновить список');
  await advance();
  expect(text()).not.toContain('Ошибка чтения');
  expect(text()).toContain('Открытый чат');
  expect(post).not.toHaveBeenCalled();
});

const payments = '/v1/org/test-payments';
const shop = {
  assistantConfigured: true,
  plans: [
    { id: 'assistant-week', product: 'assistant', amountRub: 299, days: 7, answers: 100 },
    { id: 'assistant-month', product: 'assistant', amountRub: 999, days: 30, answers: 500 },
    { id: 'secretary-month', product: 'secretary', amountRub: 499, days: 30 },
  ],
  products: [{ product: 'assistant', status: 'available' }, { product: 'secretary', status: 'available' }],
};
const sandbox = { enabled: false, testPaymentsEnabled: true };

it.each([
  ['7 дней', 299, 100, 'assistant-week'],
  ['30 дней', 999, 500, 'assistant-month'],
] as const)('показывает условия и оформляет выбранный пакет на %s только после подтверждения', async (days, rub, count, planId) => {
  const assign = jest.fn();
  Object.assign(window, { location: { assign, hash: '' } });
  get.mockResolvedValueOnce(sandbox);
  post.mockResolvedValueOnce(shop);
  await render();
  expect(post.mock.calls[0][0]).toBe(payments + '/check');
  expect(text()).toContain('Деньги не спишутся');
  expect(field().props.disabled).toBe(true);
  click(days + ' · ' + rub + ' ₽ · ' + count + ' ответов');
  click('Купить за ' + rub + ' ₽');
  expect(text()).toContain('arena');
  expect(text()).toContain(count + ' ответов');
  expect(text()).toContain('Без автопродления');
  expect(post).toHaveBeenCalledTimes(1);
  const confirmationUrl = 'https://yoomoney.ru/checkout/payments/test';
  post.mockResolvedValueOnce({ confirmationUrl });
  click('Перейти в ЮKassa');
  await advance();
  expect(post).toHaveBeenLastCalledWith(payments, { product: 'assistant', expectedOrgId: 'club', planId });
  expect(assign).toHaveBeenCalledWith(confirmationUrl);
  expect(get).toHaveBeenCalledTimes(1);
});

it('по возврату из ЮKassa сверяет оплату, открывает чат и обновляет остаток после ответа', async () => {
  Object.assign(window, { location: { hash: '#studio-assistant' } });
  const active = { ...sandbox, enabled: true, answersRemaining: 100, answerLimit: 100, validUntil: '2027-01-21T14:00:00Z' };
  get.mockResolvedValueOnce(sandbox).mockResolvedValueOnce(active);
  post.mockResolvedValueOnce({ ...shop, products: [
    { product: 'assistant', status: 'succeeded', planId: 'assistant-week', validUntil: active.validUntil },
  ] });
  await render(false);
  for (let i = 0; i < 6; i++) await advance();
  expect(text()).toContain('100 из 100');
  expect(field().props.disabled).toBe(false);
  expect(post).toHaveBeenCalledTimes(1);
  get.mockResolvedValueOnce({ ...active, answersRemaining: 99 });
  post.mockResolvedValueOnce({ ...empty, version: 1, action: 'reply', messages: [{ role: 'assistant', content: 'Турнир' }] });
  type('Как добавить ковёр?');
  act(submit);
  await advance();
  await advance();
  expect(text()).toContain('99 из 100');
});

it('показывает досрочное продление и прибавляет пакет к остатку в предварительном расчёте', async () => {
  const assign = jest.fn();
  Object.assign(window, { location: { assign, hash: '' } });
  const validUntil = '2099-01-21T11:00:00.000Z';
  get.mockResolvedValueOnce({ ...sandbox, enabled: true, answersRemaining: 80, answerLimit: 100, validUntil });
  const current = { ...shop, products: [
    { product: 'assistant', status: 'succeeded', planId: 'assistant-week', validUntil, answersRemaining: 80 },
  ] };
  post.mockResolvedValueOnce(current).mockResolvedValueOnce(current);
  await render();
  type('Мой вопрос');
  click('Продлить');
  await advance();
  expect(text()).toContain('580 ответов');
  click('Вернуться в чат');
  await advance();
  expect(field().props.value).toBe('Мой вопрос');
  click('Продлить');
  await advance();
  click('7 дней · 299 ₽ · 100 ответов');
  expect(text()).toContain('180 ответов');
  click('Продлить за 299 ₽');
  expect(text()).toContain('180 ответов');
  expect(text()).toContain('28.01.2099');
  expect(post.mock.calls.every(([url]) => url === payments + '/check')).toBe(true);
  const confirmationUrl = 'https://yoomoney.ru/checkout/payments/test';
  post.mockResolvedValueOnce({ confirmationUrl });
  click('Перейти в ЮKassa');
  await advance();
  expect(post).toHaveBeenLastCalledWith(payments, {
    product: 'assistant', expectedOrgId: 'club', planId: 'assistant-week', renewFrom: validUntil,
  });
  expect(assign).toHaveBeenCalledWith(confirmationUrl);
});

it('при возврате с продления ненулевого пакета показывает чат с пополненным балансом', async () => {
  Object.assign(window, { location: { hash: '#studio-assistant' } });
  const status = { ...sandbox, enabled: true, answersRemaining: 80, answerLimit: 100, validUntil: '2099-01-21T10:00:00Z' };
  const next = { ...status, answerLimit: 200, answersRemaining: 180, validUntil: '2099-01-28T10:00:00Z' };
  get.mockImplementation(async url => {
    if (url === apiUrl + '/status') return post.mock.calls.length ? next : { ...status, paymentPending: true };
    return url === sessions ? items : empty;
  });
  post.mockResolvedValueOnce({ ...shop, products: [
    { product: 'assistant', status: 'succeeded', planId: 'assistant-week', validUntil: next.validUntil },
  ] });
  await render(false);
  for (let i = 0; i < 7; i++) await advance();
  expect(text()).toContain('180 из 200');
  expect(field().props.disabled).toBe(false);
  expect(post).toHaveBeenCalledTimes(1);
});

it('оставляет историю при исчерпании лимита и открывает продление по кнопке', async () => {
  get.mockResolvedValueOnce({ ...sandbox, enabled: true, answersRemaining: 0, answerLimit: 500 });
  history = { ...empty, messages: [{ role: 'assistant', content: 'Последний ответ' }] };
  await render();
  expect(text()).toContain('Последний ответ');
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce(shop);
  click('Выбрать пакет');
  await advance();
  expect(text()).toContain('Купить за 999 ₽');
  click('Вернуться к истории');
  expect(text()).toContain('Последний ответ');
});

it('проверяет незавершённое продление при возврате и позволяет вернуться к истории', async () => {
  Object.assign(window, { location: { hash: '#studio-assistant' } });
  get.mockResolvedValueOnce({ ...sandbox, enabled: true, paymentPending: true, answersRemaining: 0, answerLimit: 100 });
  history = { ...empty, messages: [{ role: 'assistant', content: 'Последний ответ' }] };
  post.mockResolvedValueOnce({ ...shop, products: [
    { product: 'assistant', status: 'pending', planId: 'assistant-month' },
  ] });
  await render(false);
  for (let i = 0; i < 4; i++) await advance();
  expect(text()).toContain('Продолжить оплату');
  click('Вернуться к истории');
  await advance();
  expect(text()).toContain('Последний ответ');
  expect(tree.root.findAllByType('form')).toHaveLength(0);
});

it('не открывает боковую панель для оплаты табло, даже по старой ссылке', async () => {
  Object.assign(window, { location: { hash: '#studio-secretary' } });
  get.mockResolvedValueOnce(sandbox);
  await render(false);
  expect(text()).toContain(toggle);
  expect(text()).not.toContain('борцовское табло');
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
});

it('предлагает продолжить только начатый тариф, даёт повторить проверку после ошибки', async () => {
  get.mockResolvedValueOnce(sandbox);
  post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...shop, products: [
    { product: 'assistant', status: 'pending', planId: 'assistant-week' },
  ] });
  await render();
  expect(text()).toContain('Не удалось проверить оплату');
  click('Проверить оплату');
  await advance();
  expect(text()).toContain('Продолжить оплату');
  expect(text()).toContain('299 ₽');
  expect(text()).not.toContain('999 ₽');
  expect(field().props.disabled).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
});

describe('личный ИИ исполнителя', () => {
  const root = sessions + '/tournament/';
  const current = root + 'cup/assignment';
  const next = root + 'final/assignment';
  const access = {
    accountId: 'person', executorId: 'assignment', eventId: 'cup', orgId: 'club', title: 'Кубок',
    enabled: true, editable: true, answerLimit: 100, answersRemaining: 80,
  };
  const chat = { ...empty, eventId: 'cup', title: 'Кубок' };
  let granted: boolean;
  beforeEach(() => {
    granted = true;
    mockUser = { role: 'account', sub: 'person', accountId: 'person' };
    mockPath = '/dashboard/events/cup';
    get.mockImplementation(async url => {
      if (url === root + 'cup/status' && granted) return access;
      if (url === root + 'final/status') return { ...access, eventId: 'final', title: 'Финал', editable: false };
      if (url === current || url === next) return [];
      throw new ApiRequestError(404, 'NOT_FOUND', 'Нет доступа');
    });
  });

  it('показывает чат только с разрешения, проверяет смену аккаунта и отзыв в открытой вкладке', async () => {
    granted = false;
    await render(false);
    expect(text()).not.toContain(toggle);
    granted = true;
    await act(async () => { await client.invalidateQueries({ queryKey: ['studio-assistant-status'] }); });
    await advance();
    expect(text()).toContain(toggle);
    click(toggle);
    await advance();
    type('Неотправленное');
    mockUser = { role: 'account', sub: 'other', accountId: 'other' };
    act(() => tree.update(layout()));
    expect(text()).not.toContain('Неотправленное');
    await advance();
    expect(text()).not.toContain(toggle);
    mockUser = { role: 'account', sub: 'person', accountId: 'person' };
    act(() => tree.update(layout()));
    await advance();
    if (!tree.root.findAllByType('dialog').length) click(toggle);
    await advance();
    granted = false;
    await act(async () => { await client.invalidateQueries({ queryKey: ['studio-assistant-status'] }); });
    await advance();
    expect(text()).not.toContain(toggle);
    expect(tree.root.findAllByType('dialog')).toHaveLength(0);
    expect(post).not.toHaveBeenCalled();
  });

  it('фиксирует турнир при отправке, изолирует историю и ввод, не показывает оплату и выбор контекста', async () => {
    await render();
    expect(text()).toContain('Личный чат');
    expect(text()).toContain('80 из 100');
    expect(text()).not.toMatch(/Создать турнир|Выбрать канал|Изменить привязку|ЮKassa|Продлить/);
    post.mockResolvedValueOnce(chat).mockResolvedValueOnce({ ...chat, action: 'reply', version: 1, topic: 'broadcast',
      messages: [{ role: 'assistant', content: 'Только для кубка' }] });
    type('Помоги с афишей');
    act(submit);
    await advance();
    expect(post).toHaveBeenNthCalledWith(1, current, { eventId: 'cup', expectedOrgId: 'club' });
    expect(post).toHaveBeenNthCalledWith(2, current + '/one', expect.objectContaining({
      eventId: 'cup', expectedOrgId: 'club', section: 'event', prompt: 'Помоги с афишей',
    }));
    expect(text()).toContain('Только для кубка');
    expect(text()).not.toContain('/dashboard#channels');
    type('Секрет кубка');
    mockPath = '/dashboard/events/final';
    act(() => tree.update(layout(false, false)));
    expect(text()).not.toMatch(/Только для кубка|Секрет кубка/);
    await advance();
    click(toggle);
    await advance();
    expect(field().props.value).toBe('');
    expect(text()).toContain('Финал');
    expect(text()).not.toMatch(/Только для кубка|Секрет кубка|Добавить ковры|Создать турнир|Выбрать канал/);
    click('Чаты');
    await advance();
    expect(text()).not.toContain('чаты вашей организации');
    click('Новый чат');
    type('Как работает табло?');
    const final = { ...empty, eventId: 'final', title: 'Финал' };
    post.mockResolvedValueOnce(final).mockResolvedValueOnce({ ...final, version: 1, action: 'reply' });
    act(submit);
    await advance();
    expect(post).toHaveBeenNthCalledWith(3, next, { eventId: 'final', expectedOrgId: 'club' });
    expect(post.mock.calls[3][1]).not.toHaveProperty('eventId');
    expect(get.mock.calls.every(([url]) => url.startsWith(root))).toBe(true);
    mockPath = '/dashboard/events';
    act(() => tree.update(layout()));
    expect(text()).not.toContain(toggle);
  });

  it('не показывает предложение купить пакет, если последний ответ уже использовал организатор', async () => {
    await render();
    post.mockResolvedValueOnce(chat).mockRejectedValueOnce(
      new ApiRequestError(403, 'ASSISTANT_LIMIT_REACHED', 'Ответы закончились. Выберите новый пакет.'),
    );
    type('Помоги с афишей');
    act(submit);
    await advance();
    expect(text()).toContain('Попросите организатора');
    expect(text()).not.toContain('Выберите новый пакет');
  });

  it('при нуле ответов оставляет историю без покупки и продления', async () => {
    get.mockResolvedValueOnce({ ...access, answersRemaining: 0 });
    await render();
    expect(text()).toContain('Ответы закончились');
    expect(text()).toContain('организатор');
    expect(text()).not.toMatch(/К оплате|Выбрать пакет|Продлить|ЮKassa/);
    expect(tree.root.findAllByType('textarea')).toHaveLength(0);
  });
});
