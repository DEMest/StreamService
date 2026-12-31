import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { accessKey, accessUrl, type Access } from './access';
import AccessPage from './page';

jest.mock('next/link', () => 'a');

const data: Access = {
  orgName: 'Клуб',
  events: [
    { id: 'a', title: 'Кубок лиги', startsOn: '2027-01-03', datesPending: false },
    { id: 'b', title: 'Первенство', startsOn: '2027-01-05', datesPending: true },
  ],
  streams: [
    { id: 'live', name: 'Зал', slug: 'arena', isPublic: true },
    { id: 'closed', name: 'Резерв', slug: 'backup', isPublic: false },
  ],
  executors: [
    { id: 'one', nickname: 'Тренер', accountId: 'owner', displayName: 'Ирина', expiresAt: null, version: 3,
      events: [{ eventId: 'a', canAssignSecretaries: true }], streamIds: ['closed'] },
    { id: 'two', nickname: 'Оператор', accountId: null, displayName: null, expiresAt: '2027-01-01T10:00:00Z', version: 1,
      events: [], streamIds: ['live'] },
    { id: 'three', nickname: 'Помощник', accountId: null, displayName: null, expiresAt: '2026-01-01T10:00:00Z', version: 2,
      events: [{ eventId: 'a', canAssignSecretaries: false }], streamIds: [] },
  ],
};

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const patch = jest.spyOn(api, 'patch');
const remove = jest.spyOn(api, 'delete');
let tree: ReactTestRenderer;
let client: QueryClient;
const printed = () => JSON.stringify(tree.toJSON());
const button = (label: string) => tree.root.findAllByType('button').find(b => b.children.join('') === label)!;
const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(30); });
const click = (name: string) => act(() => button(name).props.onClick());
const edit = (name: string) => act(() => tree.root.findByProps({ 'aria-label': 'Настроить доступ · ' + name }).props.onClick());
const submit = () => act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
const change = (name: string, value: string) => act(() => tree.root.findByProps({ name }).props.onChange({ target: { value } }));
function check(text: string, checked: boolean) {
  const box = tree.root.findAllByProps({ type: 'checkbox' }).find(input =>
    input.props['aria-label'] === text || (!input.props['aria-label'] && input.parent!.children.includes(text)));
  act(() => box!.props.onChange({ target: { checked } }));
}

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-19') });
  jest.clearAllMocks();
  Object.assign(globalThis, { window: { confirm: jest.fn(() => true) } });
  client = new QueryClient();
  get.mockResolvedValue(data);
  patch.mockResolvedValue({});
  remove.mockResolvedValue(undefined);
  post.mockResolvedValue({ id: 'draft', link: 'https://example.test/profile#executorInvitation=abc', expiresAt: '2027-01-03T13:00:00Z' });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render() {
  act(() => { tree = create(<QueryClientProvider client={client}><AccessPage /></QueryClientProvider>); });
  await advance();
}

it('сводит права по людям и находит исполнителя по каналу, турниру и имени аккаунта', async () => {
  await render();
  expect(printed()).toContain('Доступ открыт');
  expect(printed()).toContain('Может назначать секретарей');
  expect(printed()).toContain('Без назначения секретарей');
  expect(printed()).toContain('Ожидает принятия');
  expect(printed()).toContain('Ссылка истекла');
  const search = (value: string) => act(() => tree.root.findByProps({ type: 'search' }).props.onChange({ target: { value } }));
  search(' РЕЗЕРВ ');
  expect(printed()).toContain('Тренер');
  expect(printed()).not.toContain('Оператор');
  search('кубок');
  expect(printed()).toContain('Тренер');
  expect(printed()).toContain('Помощник');
  search('ирина');
  expect(printed()).not.toContain('Помощник');
  expect(printed()).toContain('Тренер');
  search('несуществующий');
  expect(printed()).toContain('никого не нашли');
});

it('выдаёт ИИ только выбранным турнирам и не смешивает его с правом назначать секретарей', async () => {
  await render();
  edit('Тренер');
  const label = 'ИИ-помощник · Кубок лиги · 03.01.2027';
  expect(tree.root.findByProps({ 'aria-label': label }).props.checked).toBe(false);
  expect(printed()).toContain('пакета организации');
  check(label, true);
  check('Назначать секретарей · Кубок лиги · 03.01.2027', false);
  check('Первенство', true);
  check('Создать пустой черновик', true);
  check('ИИ-помощник · Создать пустой черновик', true);
  submit();
  await advance();
  expect(patch).toHaveBeenCalledWith(accessUrl + '/one', expect.objectContaining({
    events: [{ eventId: 'a', canAssignSecretaries: false, canUseAssistant: true },
      { eventId: 'b', canAssignSecretaries: false }],
    createDraft: true, draftCanUseAssistant: true, draftCanAssignSecretaries: false, streamIds: ['closed'],
  }));
});

it('различает турниры с одинаковыми названием и датой в карточке и при выборе', async () => {
  const second = { ...data.events[0], id: 'cup-20270103' };
  get.mockResolvedValue({
    ...data, events: [...data.events, second],
    executors: [{ ...data.executors[0], events: [{ eventId: second.id, canAssignSecretaries: false }] }],
  });
  await render();
  expect(printed()).toContain('Кубок лиги · 03.01.2027 · #20270103');
  edit('Тренер');
  check('Кубок лиги · 03.01.2027 · #a', true);
  check('Назначать секретарей · Кубок лиги · 03.01.2027 · #20270103', true);
  submit();
  await advance();
  expect(patch).toHaveBeenCalledWith(accessUrl + '/one', expect.objectContaining({
    events: [{ eventId: second.id, canAssignSecretaries: true }, { eventId: 'a', canAssignSecretaries: false }],
  }));
});

it.each(data.executors)('показывает «Нет назначений» и требует выбрать новые права для «$nickname»', async person => {
  get.mockResolvedValue({ ...data, executors: [{ ...person, events: [], streamIds: [] }] });
  await render();
  expect(printed()).toContain('Нет назначений');
  expect(printed()).not.toMatch(/Доступ открыт|Ожидает принятия|Ссылка истекла|До /);
  edit(person.nickname);
  const action = person.accountId ? 'Сохранить доступ' : 'Создать новую ссылку';
  expect(button(action).props.disabled).toBe(true);
  submit();
  await advance();
  expect(patch).not.toHaveBeenCalled();
  check('Первенство', true);
  expect(button(action).props.disabled).toBe(false);
});

it('блокирует сохранение, если последний канал удалён во время редактирования', async () => {
  await render();
  edit('Оператор');
  await advance();
  act(() => {
    client.setQueryData(accessKey, {
      ...data, streams: [data.streams[1]], executors: [{ ...data.executors[1], streamIds: [] }],
    });
  });
  await advance();
  expect(printed()).toContain('Права изменились');
  expect(button('Создать новую ссылку').props.disabled).toBe(true);
  submit();
  expect(patch).not.toHaveBeenCalled();
});

it('выдаёт доступ к нескольким турнирам с разными правами и одной закрытой трансляции', async () => {
  await render();
  click('Дать доступ');
  click('Ссылка или QR');
  change('nickname', 'Андрей');
  expect(button('Создать ссылку').props.disabled).toBe(true);
  check('Кубок лиги · 03.01.2027', true);
  check('Назначать секретарей · Кубок лиги · 03.01.2027', true);
  check('Первенство', true);
  check('Резерв · /backup · Закрытая', true);
  expect(printed()).toContain('Скопированные ключи продолжат работать');
  submit();
  await advance();
  expect(post).toHaveBeenCalledWith('/v1/org/events/executor-invitations', {
    nickname: 'Андрей', events: [{ eventId: 'a', canAssignSecretaries: true }, { eventId: 'b', canAssignSecretaries: false }],
    streamIds: ['closed'],
  });
  expect(printed()).toContain('Одноразовая ссылка');
  expect(JSON.stringify(client.getQueryData(accessKey))).not.toContain('#executorInvitation');
});

it('открывает назначения секретаря на выбранном турнире без выдачи прав исполнителя', async () => {
  await render();
  click('Дать доступ');
  click('Секретарь');
  expect(tree.root.findAllByProps({ name: 'nickname' })).toHaveLength(0);
  change('secretaryTournament', 'b');
  expect(tree.root.findByProps({ href: '/dashboard/events/b/secretary#access' }).children).toContain('Перейти к назначениям');
  expect(post).not.toHaveBeenCalled();
});

it('требует выбрать получателя и после сверки ID отправляет адресное приглашение без ссылки', async () => {
  const publicId = '051112648271931';
  await render();
  click('Дать доступ');
  check('Первенство', true);
  change('nickname', 'Иван');
  submit();
  expect(post).not.toHaveBeenCalled();
  get.mockResolvedValueOnce({ displayName: 'Анна', publicId, avatarUrl: null });
  act(() => tree.root.findByProps({ 'aria-label': 'Получатель приглашения' }).props.onChange({ target: { value: '051 112 648 271 931' } }));
  click('Найти');
  await advance();
  expect(get).toHaveBeenLastCalledWith('/v1/public/profiles/' + publicId);
  expect(button('Отправить приглашение').props.disabled).toBe(true);
  act(() => tree.root.findAllByType('button').find(node => node.findAllByType('span')
    .some(span => span.children.includes('Выбрать')))!.props.onClick());
  post.mockResolvedValueOnce({ id: 'b', expiresAt: '2027-01-03T13:00:00Z' });
  submit();
  await advance();
  expect(post).toHaveBeenCalledWith('/v1/org/events/executor-invitations', {
    publicId, nickname: 'Анна', events: [{ eventId: 'b', canAssignSecretaries: false }], streamIds: [],
  });
  expect(printed()).toContain('Приглашение отправлено');
  expect(printed()).not.toContain('Одноразовая ссылка');
});

it('отправляет приглашение по почте без запроса на проверку регистрации', async () => {
  await render();
  click('Дать доступ');
  const email = 'alex@example.test';
  get.mockClear();
  act(() => tree.root.findByProps({ 'aria-label': 'Получатель приглашения' }).props.onChange({ target: { value: email } }));
  click('Выбрать');
  await advance();
  expect(get).not.toHaveBeenCalled();
  check('Зал · /arena', true);
  submit();
  await advance();
  expect(post).toHaveBeenCalledWith('/v1/org/events/executor-invitations', { email, nickname: 'alex', events: [], streamIds: ['live'] });
});

it.each([['Подтвердить', 'approve'], ['Отклонить', 'reject']])('%s заявку с показанной версией', async (action, path) => {
  const requestedBy = { displayName: 'Анна', publicId: '051112648271931' };
  get.mockResolvedValue({ ...data, executors: [{ ...data.executors[1], requestedBy }] });
  await render();
  expect(printed()).toContain('Анна · 051 112 648 271 931');
  click(action);
  await advance();
  expect(post).toHaveBeenCalledWith(accessUrl + '/two/' + path, { version: 1 });
});

it('разрешает доступ только к каналу, без создания турнира', async () => {
  await render();
  click('Дать доступ');
  click('Ссылка или QR');
  change('nickname', 'Режиссёр');
  check('Зал · /arena', true);
  submit();
  await advance();
  expect(post).toHaveBeenCalledWith('/v1/org/events/executor-invitations', {
    nickname: 'Режиссёр', events: [], streamIds: ['live'],
  });
});

it('показывает затронутые приглашения секретарям по турнирам', async () => {
  get.mockResolvedValue({ ...data, executors: [{
    ...data.executors[0], pendingSecretaryInvitations: [{ eventId: 'a', count: 2 }, { eventId: 'b', count: 1 }],
    events: [{ eventId: 'a', canAssignSecretaries: true }, { eventId: 'b', canAssignSecretaries: true }],
  }] });
  await render();
  edit('Тренер');
  check('Назначать секретарей · Первенство', false);
  expect(printed()).toContain('Закроются приглашения секретарям — Первенство · 1.');
  expect(printed()).not.toContain('03.01.2027 · 2');
});

it('меняет права действующего исполнителя и предупреждает о ключах при отзыве канала', async () => {
  await render();
  edit('Тренер');
  expect(button('Создать новую ссылку')).toBeUndefined();
  check('Назначать секретарей · Кубок лиги · 03.01.2027', false);
  check('Резерв · /backup · Закрытая', false);
  expect(printed()).toContain('Смените их в настройках канала');
  submit();
  await advance();
  expect(patch).toHaveBeenCalledWith(accessUrl + '/one', {
    nickname: 'Тренер', version: 3, events: [{ eventId: 'a', canAssignSecretaries: false }], streamIds: [],
  });
  expect(button('Сохранить доступ')).toBeUndefined();
});

it('не отправляет старые права после обновления версии в соседней вкладке', async () => {
  await render();
  edit('Тренер');
  await advance();
  act(() => { client.setQueryData(accessKey, { ...data, executors: [{ ...data.executors[0], version: 4 }] }); });
  await advance();
  expect(printed()).toContain('Права изменились');
  expect(button('Сохранить доступ').props.disabled).toBe(true);
  submit();
  expect(patch).not.toHaveBeenCalled();
});

it('просит обновить права, если при сохранении сервер обнаружил конфликт', async () => {
  await render();
  edit('Тренер');
  patch.mockRejectedValueOnce(new ApiRequestError(409, 'CONFLICT', 'Права уже изменены'));
  change('nickname', 'Тренер клуба');
  submit();
  await advance();
  expect(printed()).toContain('Обновите страницу');
});

it.each([data.executors[1], data.executors[2]])('заменяет ссылку одновременно с правками приглашения «$nickname»', async person => {
  const invitation = { id: 'b', link: 'https://example.test/profile#executorInvitation=new', expiresAt: '2027-01-03T13:00:00Z' };
  patch.mockResolvedValueOnce({ invitation });
  await render();
  edit(person.nickname);
  expect(printed()).toContain('прежняя ссылка перестанет действовать');
  expect(button('Создать новую ссылку').props.type).toBe('submit');
  expect(button('Сохранить доступ')).toBeUndefined();
  change('nickname', ' Новый помощник ');
  check('Первенство', true);
  submit();
  await advance();
  expect(patch).toHaveBeenCalledWith(accessUrl + '/' + person.id, {
    nickname: 'Новый помощник', version: person.version, streamIds: person.streamIds,
    events: [...person.events, { eventId: 'b', canAssignSecretaries: false }],
  });
  expect(post).not.toHaveBeenCalled();
  expect(printed()).toContain('Приглашение готово');
  const dialog = tree.root.findByType('dialog');
  expect(dialog.findByProps({ readOnly: true }).props.value).toBe(invitation.link);
  expect(dialog.findAllByType('p').some(p => p.children.join('').includes('лично исполнителю «Новый помощник»'))).toBe(true);
});

it('отзывает весь доступ одного исполнителя только после подтверждения', async () => {
  await render();
  edit('Тренер');
  click('Отозвать весь доступ');
  await advance();
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Скопированные ключи'));
  expect(remove).toHaveBeenCalledWith(accessUrl + '/one?version=3');
});

it('даёт повторить загрузку списка после ошибки и показывает пустое состояние', async () => {
  get.mockRejectedValueOnce(new Error('Ошибка сети')).mockResolvedValueOnce({ ...data, executors: [] });
  await render();
  expect(button('Дать доступ').props.disabled).toBe(true);
  click('Повторить');
  await advance();
  expect(printed()).toContain('пригласить первого');
  expect(button('Дать доступ').props.disabled).toBe(false);
});
