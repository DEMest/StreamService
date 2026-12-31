import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import AdminPage from './page';

jest.mock('next/link', () => 'a');
jest.mock('@/components/PublicLayout', () => ({ PublicLayout: 'main' }));
jest.mock('@phosphor-icons/react', () => new Proxy({}, { get: () => 'svg' }));

let client: QueryClient;
let tree: ReactTestRenderer;
const patch = jest.spyOn(api, 'patch');
const flush = () => act(async () => { await jest.advanceTimersByTimeAsync(10); });
const toggle = (slug: string) => tree.root.findByProps({ 'aria-label': `Подписка на «Секретарь» для @${slug}` });
const input = () => tree.root.findByProps({ 'aria-label': 'Последний день подписки' });
const forever = () => tree.root.findByProps({ children: 'Навсегда' });
const assistant = (slug: string) => tree.root.findByProps({ role: 'switch', 'aria-label': `ИИ-помощник Студии для @${slug}` });
const assistantInfo = () => tree.root.findByProps({ id: assistant('club').props['aria-describedby'] });

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-15T12:00:00Z') });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  jest.spyOn(api, 'get').mockResolvedValue([
    { id: '1', name: 'Клуб', slug: 'club', isActive: true, secretaryUntil: null,
      studioAssistantEnabled: false, studioAssistantConfigured: true },
    { id: '2', name: 'Школа', slug: 'school', isActive: true, secretaryUntil: '2027-01-01T00:00:00.000Z',
      studioAssistantEnabled: true, studioAssistantConfigured: true },
  ]);
  act(() => { tree = create(<QueryClientProvider client={client}><AdminPage /></QueryClientProvider>); });
  await flush();
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  patch.mockReset();
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

it('после ошибки загрузки организаций позволяет повторно получить список с доступами', async () => {
  jest.mocked(api.get).mockRejectedValueOnce(new Error('Ошибка сети'));
  await act(async () => { await client.resetQueries(); });
  await flush();
  const alert = tree.root.findByProps({ role: 'alert' });
  expect(alert.children.join('')).toContain('Не удалось загрузить организации');
  await act(async () => { await alert.findByProps({ children: 'Повторить' }).props.onClick(); });
  await flush();
  expect(assistant('school').props['aria-checked']).toBe(true);
});

it('показывает условия плагина и меняет только доступ выбранной организации к помощнику', async () => {
  expect(assistantInfo().children.join('')).toMatch(/Плагин.*оплачивает владелец ключа.*Лимита запросов для организации нет/);
  expect(JSON.stringify(tree.toJSON())).not.toMatch(/DeepSeek/i);
  expect(assistant('club').props['aria-checked']).toBe(false);
  patch.mockResolvedValueOnce({ studioAssistantEnabled: true, studioAssistantConfigured: true });
  act(() => assistant('club').props.onClick());
  await flush();
  expect(patch).toHaveBeenCalledWith('/v1/admin/orgs/club', { studioAssistantEnabled: true });
  expect(assistant('club').props['aria-checked']).toBe(true);

  patch.mockResolvedValueOnce({ studioAssistantEnabled: false, studioAssistantConfigured: true });
  act(() => assistant('school').props.onClick());
  await flush();
  expect(patch).toHaveBeenLastCalledWith('/v1/admin/orgs/school', { studioAssistantEnabled: false });
  expect(assistant('school').props['aria-checked']).toBe(false);
  expect(assistant('club').props['aria-checked']).toBe(true);
  expect(toggle('school').children.join('')).toContain('31.12.2026 (UTC)');
});

it('блокирует переключатель на время запроса и показывает ошибку без изменения доступа', async () => {
  let reject!: (error: Error) => void;
  patch.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  act(() => assistant('club').props.onClick());
  await flush();
  expect(assistant('club').props.disabled).toBe(true);
  expect(assistant('school').props.disabled).toBe(false);
  expect(tree.root.findByProps({ role: 'status' }).children).toEqual(['Сохраняем…']);
  reject(new Error('Не удалось подключить помощника'));
  await flush();
  expect(tree.root.findByProps({ role: 'alert' }).children).toEqual(['Не удалось подключить помощника']);
  expect(assistant('club').props['aria-checked']).toBe(false);
  expect(assistant('club').props.disabled).toBe(false);
});

it('без ключа внешнего сервиса позволяет только отключить доступ', async () => {
  act(() => {
    client.setQueryData<object[]>(['admin-orgs'], rows => rows?.map(row => ({ ...row, studioAssistantConfigured: false })));
  });
  await flush();
  expect(assistantInfo().findByType('span').children.join('')).toContain('не задан ключ внешнего сервиса');
  expect(assistant('club').props.disabled).toBe(true);
  expect(assistant('school').props.disabled).toBe(false);
  patch.mockResolvedValueOnce({ studioAssistantEnabled: false, studioAssistantConfigured: false });
  act(() => assistant('school').props.onClick());
  await flush();
  expect(patch).toHaveBeenCalledWith('/v1/admin/orgs/school', { studioAssistantEnabled: false });
  expect(assistant('school').props.disabled).toBe(true);
});

it('«Навсегда» подключает выбранную организацию по 31 декабря 2085 года без ввода даты', async () => {
  patch.mockResolvedValueOnce({ secretaryUntil: '2086-01-01T00:00:00.000Z' });
  act(() => toggle('club').props.onClick());
  expect(forever().props.type).toBe('button');
  expect(forever().props.disabled).toBe(false);
  act(() => forever().props.onClick());
  await flush();
  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenCalledWith('/v1/admin/orgs/club', { secretaryUntil: '2085-12-31' });
  expect(toggle('club').children.join('')).toContain('31.12.2085 (UTC)');
  expect(toggle('school').children.join('')).toContain('31.12.2026 (UTC)');
  act(() => toggle('club').props.onClick());
  expect(input().props.value).toBe('2085-12-31');
  expect(forever().props.disabled).toBe(true);
});

it('«Навсегда» не сокращает подписку с более поздним сроком', async () => {
  patch.mockResolvedValueOnce({ secretaryUntil: '2091-01-01T00:00:00.000Z' });
  act(() => toggle('school').props.onClick());
  act(() => input().props.onChange({ target: { value: '2090-12-31' } }));
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  await flush();
  act(() => toggle('school').props.onClick());
  expect(forever().props.disabled).toBe(true);
});

it('показывает последний оплаченный день UTC и меняет только подписку выбранной организации', async () => {
  expect(toggle('school').children.join('')).toContain('31.12.2026 (UTC)');
  patch.mockResolvedValueOnce({ secretaryUntil: '2028-03-01T00:00:00.000Z' })
    .mockResolvedValueOnce({ secretaryUntil: null });
  act(() => toggle('club').props.onClick());
  expect(input().props.value).toBe('');
  expect(tree.root.findByProps({ type: 'submit' }).props.disabled).toBe(true);
  act(() => input().props.onChange({ target: { value: '2028-02-29' } }));
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  await flush();
  expect(patch).toHaveBeenLastCalledWith('/v1/admin/orgs/club', { secretaryUntil: '2028-02-29' });
  expect(toggle('club').children.join('')).toContain('29.02.2028 (UTC)');
  act(() => toggle('club').props.onClick());
  expect(input().props.value).toBe('2028-02-29');
  act(() => tree.root.findByProps({ children: 'Отключить подписку' }).props.onClick());
  await flush();
  expect(patch).toHaveBeenLastCalledWith('/v1/admin/orgs/club', { secretaryUntil: null });
  expect(toggle('club').findByProps({ children: 'Подключить' })).toBeDefined();
  expect(toggle('school').children.join('')).toContain('31.12.2026 (UTC)');
});

it('при ошибке продления оставляет выбранную дату в форме и прежний подтверждённый срок в списке', async () => {
  patch.mockRejectedValueOnce(new Error('Не удалось сохранить срок'));
  act(() => toggle('school').props.onClick());
  act(() => input().props.onChange({ target: { value: '2027-12-31' } }));
  act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
  await flush();
  expect(tree.root.findByProps({ role: 'alert' }).children).toEqual(['Не удалось сохранить срок']);
  expect(input().props.value).toBe('2027-12-31');
  act(() => tree.root.findByProps({ children: 'Отмена' }).props.onClick());
  expect(toggle('school').children.join('')).toContain('31.12.2026 (UTC)');
});

it('при включённых приглашениях создаёт клуб по почте без пароля и объясняет сбой доставки', async () => {
  const post = jest.spyOn(api, 'post').mockResolvedValue({ orgId: 'new', delivered: false });
  try {
    client.setQueryData(['owner-invitations-admin'], { enabled: true, pending: [] });
    await flush();
    act(() => tree.root.findAllByType('button').find(node => node.children.includes('Новая организация'))!.props.onClick());
    expect(tree.root.findAllByProps({ type: 'password' })).toHaveLength(0);
    const data = new FormData();
    data.set('slug', 'new-club');
    data.set('email', 'owner@example.test');
    const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
    try {
      act(() => tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() }));
      await flush();
    } finally { formData.mockRestore(); }
    expect(post).toHaveBeenCalledWith('/v1/admin/owner-invitations', { slug: 'new-club', email: 'owner@example.test' });
    expect(JSON.stringify(tree.toJSON())).toContain('письмо не отправлено');
  } finally { post.mockRestore(); }
});

it('адрес главного администратора в списке служебных аккаунтов не редактируется', async () => {
  jest.mocked(api.get).mockResolvedValueOnce([
    { id: '1', login: 'root', main: true, role: 'superadmin', email: 'info@example.test' },
    { id: '2', login: 'editor', role: 'ad_manager', email: null },
  ]);
  act(() => tree.root.findAllByType('button').find(node => node.children.includes('Служебные аккаунты'))!.props.onClick());
  await flush();
  expect(tree.root.findAllByProps({ type: 'email' })).toHaveLength(1);
  expect(JSON.stringify(tree.toJSON())).toContain('info@example.test');
});
