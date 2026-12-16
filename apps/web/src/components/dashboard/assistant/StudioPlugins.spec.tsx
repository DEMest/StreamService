import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { StudioPlugins } from './StudioPlugins';
import { useStudioDraft } from './StudioAssistantContext';

const mockPush = jest.fn();
let mockPath: string;
let mockUser: Partial<ApiSchemas['CurrentUserDto']>;
jest.mock('@/hooks/useMe', () => ({ useMe: () => mockUser }));
jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({ push: mockPush }) }));

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const confirm = jest.fn();
const apiUrl = '/v1/org/events/assistant';
const empty = { orgId: 'club', version: 0, messages: [] };
let client: QueryClient;
let tree: ReactTestRenderer;
let history: ApiSchemas['StudioChatDto'];

function Editor({ dirty, editable }: { dirty: boolean; editable: boolean }) {
  useStudioDraft({ id: 'cup', title: 'Кубок', editable, dirty, busy: false });
  return <h1>Кубок</h1>;
}

const layout = (dirty = false, editable = true) => <QueryClientProvider client={client}>
  <StudioPlugins>{mockPath === '/dashboard/events/cup'
    ? <Editor dirty={dirty} editable={editable} /> : <h1>Студия</h1>}</StudioPlugins>
</QueryClientProvider>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Object.assign(globalThis, { window: { confirm } });
  client = new QueryClient();
  mockUser = { role: 'org_admin', orgId: 'club' };
  mockPath = '/dashboard';
  history = empty;
  get.mockReset().mockImplementation(async path => {
    if (path === apiUrl + '/status') return { enabled: true };
    if (path === apiUrl + '/chat') return history;
    throw new Error(path);
  });
  post.mockReset();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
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
  }
}

it('после перехода закрытие панели возвращает странице всю ширину', async () => {
  await render();
  const workspace = () => tree.root.findByProps({ className: 'studio-workspace' });
  expect(workspace().props['data-assistant-open']).toBe(true);
  mockPath = '/dashboard/events';
  act(() => tree.update(layout()));
  act(() => tree.root.findByProps({ 'aria-label': 'Свернуть ИИ-помощника' }).props.onClick());
  expect(workspace().props['data-assistant-open']).toBeUndefined();
  expect(tree.root.findAllByType('dialog')).toHaveLength(0);
  expect(tree.root.findByProps({ 'aria-label': toggle }).props['aria-expanded']).toBe(false);
});

it('прячет плагин и не читает историю при выключенном доступе', async () => {
  get.mockResolvedValueOnce({ enabled: false });
  await render(false);
  expect(text()).not.toContain(toggle);
  expect(get).toHaveBeenCalledTimes(1);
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
  expect(post).toHaveBeenCalledWith(apiUrl + '/chat', {
    expectedOrgId: 'club', section: 'studio', version: 0, prompt, timeZone: expect.any(String),
  });
  expect(mockPush).not.toHaveBeenCalled();
  expect(text()).toContain('/dashboard#channels');
  type('ещё вопрос');
  mockPath = '/dashboard/events';
  act(() => tree.update(layout()));
  expect(text()).toContain('Откройте канал');
  expect(field().props.value).toBe('ещё вопрос');
  expect(get).toHaveBeenCalledTimes(2);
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

it('защищает ручные правки и отправляет выбранный черновик вместо предыдущего', async () => {
  history = { ...empty, eventId: 'old', version: 3 };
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
  expect(post).toHaveBeenCalledWith(apiUrl + '/chat', expect.objectContaining({ eventId: 'cup', version: 3 }));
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
  expect(text()).not.toContain(toggle);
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
