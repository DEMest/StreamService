import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { LEGAL } from '@/lib/legal';
import { ProfileAccount } from './ProfileAccount';

jest.mock('next/link', () => 'next-link');
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: mockPush }) }));

const guest = new ApiRequestError(401, undefined, 'Войдите');
const account = {
  id: 'a', organizations: [{ id: 'org', name: 'Школа' }], needsConsent: false,
  needsContextSelection: false, consentVersion: LEGAL.version,
};
const identity = { displayName: 'Ольга', email: 'test@example.invalid', avatarUrl: '/api/v1/me/avatar' };
const personal = { role: 'account', sub: 'a', account };
const organization = { ...personal, role: 'org_admin', orgId: 'org', orgSlug: 'school' };

let tree: ReactTestRenderer;
let client: QueryClient;
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const byText = (text: string) => tree.root.findAllByType('button').find(node => node.children.includes(text))!;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  get.mockReset();
  mockPush.mockReset();
  post.mockReset().mockImplementation(async path => path.endsWith('/preview')
    ? { orgName: 'Клуб', expiresAt: '2027-01-01T00:00:00Z', open: false } : {});
  Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: { pathname: '/profile', hash: '', search: '' }, history: { replaceState: jest.fn() } }) });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  jest.useRealTimers();
});

function mockSessionStorage() {
  const stored = new Map<string, string>();
  Object.assign(globalThis, {
    sessionStorage: { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored), removeItem: stored.delete.bind(stored) },
  });
  return stored;
}

it('во время переноса сообщает об автоматической выдаче ID без запроса страны', async () => {
  get.mockImplementation(async path => {
    if (path === '/v1/auth/me') return { ...personal, account: { ...account, needsPublicId: true } };
    if (path === '/v1/auth/id-countries') return { countries: [] };
    return identity;
  });
  await render();
  expect(JSON.stringify(tree.toJSON())).toContain('ID появится автоматически');
  expect(tree.root.findAllByProps({ name: 'countryCode' })).toHaveLength(0);
  expect(get.mock.calls.some(([path]) => path === '/v1/auth/id-countries')).toBe(false);
  expect(post).not.toHaveBeenCalled();
});

it('сохраняет ссылку исполнителя до автоматической выдачи ID', async () => {
  const token = 'V'.repeat(43);
  window.location.hash = '#executorInvitation=' + token;
  const stored = mockSessionStorage();
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  post.mockResolvedValueOnce({ orgName: 'Клуб', displayName: 'Анна', publicId: null, expiresAt: '2027-01-03T13:00:00Z', open: true });
  await render();
  expect(JSON.stringify(tree.toJSON())).toContain('ID появится автоматически');
  expect(byText('Отправить заявку').props.disabled).toBe(true);
  expect(stored.get('executorInvitation')).toBe(token);
  expect(post).toHaveBeenCalledTimes(1);
});

it('сохраняет приглашение исполнителя при регистрации, подставляет ник и открывает турнир после принятия', async () => {
  const token = 'E'.repeat(43);
  window.location.hash = '#executorInvitation=' + token + '&nickname=' + encodeURIComponent('Лев + 2');
  const stored = mockSessionStorage();
  get.mockRejectedValueOnce(guest).mockResolvedValueOnce({ countries: [] });
  await render();
  expect(window.history.replaceState).toHaveBeenCalledWith(undefined, '', '/profile');
  expect(stored.get('executorInvitation')).toBe(token);
  expect(byText('Принять приглашение')).toBeUndefined();
  act(() => byText('Создать аккаунт').props.onClick());
  expect(tree.root.findByProps({ name: 'displayName' }).props.defaultValue).toBe('Лев + 2');
  await sendForm({ email: 'new@example.test', password: 'test-password', displayName: 'Лев', consent: 'on' });
  expect(post).toHaveBeenCalledWith('/v1/auth/register', {
    displayName: 'Лев', email: 'new@example.test', password: 'test-password', consent: true, consentVersion: LEGAL.version,
  });
  // Письмо открыли в другой вкладке. Возвращаемся в профиль после обновления сессии.
  act(() => tree.unmount());
  client.clear();
  window.location.hash = '';
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ ...personal, account: { ...account, hasDelegatedEvents: true } });
  await render();
  expect(post).toHaveBeenLastCalledWith('/v1/me/executor-invitations/preview', { token });
  expect(tree.root.findAllByProps({ href: '/dashboard/events' })).toHaveLength(0);
  post.mockResolvedValueOnce({ id: 'cup' });
  await act(async () => { byText('Принять приглашение').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenLastCalledWith('/v1/me/executor-invitations/accept', { token });
  expect(stored.size).toBe(0);
  expect(byText('Принять приглашение')).toBeUndefined();
  expect(tree.root.findByProps({ href: '/dashboard/events' }).children).toContain('Студия');
  expect(mockPush).toHaveBeenCalledWith('/dashboard/events/cup');
});

it.each(['events', 'channels'])('открывает список %s после принятия набора прав', async section => {
  window.location.hash = '#executorInvitation=' + 'C'.repeat(43);
  const updated = { ...account, hasDelegatedStreams: true, hasDelegatedEvents: section === 'events' };
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...personal, account: updated });
  await render();
  post.mockResolvedValueOnce({ id: 'resource', section });
  await act(async () => { byText('Принять приглашение').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(mockPush).toHaveBeenCalledWith('/dashboard/' + section);
  expect(tree.root.findByProps({ href: '/dashboard/' + section }).children).toContain('Студия');
});

it('по открытой ссылке после предпросмотра отправляет только заявку и не переводит в Студию', async () => {
  const token = 'T'.repeat(43);
  window.location.hash = '#executorInvitation=' + token;
  const stored = mockSessionStorage();
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity).mockResolvedValueOnce(personal);
  post.mockResolvedValueOnce({ orgName: 'Школа', displayName: 'Анна', publicId: '051112648271931', expiresAt: '2027-01-03T13:00:00Z', open: true })
    .mockResolvedValueOnce({ id: 'application', section: 'requested' });
  await render();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/v1/me/executor-invitations/preview', { token });
  expect(JSON.stringify(tree.toJSON())).toContain('051 112 648 271 931');
  expect(byText('Принять приглашение')).toBeUndefined();
  await act(async () => { byText('Отправить заявку').props.onClick(); await jest.advanceTimersByTimeAsync(20); });
  expect(post).toHaveBeenLastCalledWith('/v1/me/executor-invitations/accept', { token, requestAccess: true });
  expect(JSON.stringify(tree.toJSON())).toContain('Заявка отправлена');
  expect(mockPush).not.toHaveBeenCalled();
  expect(stored.size).toBe(0);
});

it('во входящих показывает права адресата и принимает конкретное приглашение', async () => {
  const item = { id: 'one', orgName: 'Клуб', expiresAt: '2027-01-03T13:00:00Z', status: 'pending', nickname: 'Тренер',
    events: [{ id: 'event', title: 'Кубок', canAssignSecretaries: true, canUseAssistant: true }], streams: [{ id: 'channel', name: 'Зал' }] };
  get.mockImplementation(async url => url === '/v1/me' ? identity : url === '/v1/auth/me'
    ? personal : { invitations: [item], assignments: [] });
  await render();
  await act(async () => { byText('Приглашения исполнителя').props.onClick(); await jest.advanceTimersByTimeAsync(20); });
  expect(JSON.stringify(tree.toJSON())).toContain('можно назначать секретарей');
  expect(JSON.stringify(tree.toJSON())).toContain('разрешён ИИ-помощник');
  expect(JSON.stringify(tree.toJSON())).toContain('управление и ключи');
  post.mockResolvedValueOnce({ id: 'event' });
  await act(async () => { byText('Принять').props.onClick(); await jest.advanceTimersByTimeAsync(20); });
  expect(post).toHaveBeenCalledWith('/v1/me/executor-invitations/accept', { invitationId: item.id });
  expect(mockPush).toHaveBeenCalledWith('/dashboard/events/event');
});

it('принимает турнир в личном профиле и позволяет закрыть отозванное приглашение', async () => {
  const token = 'X'.repeat(43);
  window.location.hash = '#executorInvitation=' + token;
  const stored = mockSessionStorage();
  get.mockResolvedValueOnce(organization).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  await render();
  expect(byText('Принять приглашение')).toBeUndefined();
  await act(async () => { byText('Личный профиль').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/context', { orgId: null });
  post.mockRejectedValueOnce(new ApiRequestError(404, undefined, 'Приглашение недоступно'));
  await act(async () => { byText('Принять приглашение').props.onClick(); });
  expect(tree.root.findByProps({ role: 'alert' }).children).toContain('Приглашение недоступно');
  expect(mockPush).not.toHaveBeenCalled();
  act(() => byText('Закрыть приглашение').props.onClick());
  expect(stored.size).toBe(0);
  expect(byText('Принять приглашение')).toBeUndefined();
});

it.each(['short', 'A'.repeat(43) + '&executorInvitation=' + 'B'.repeat(43)])(
  'не даёт принять повреждённое приглашение исполнителя', async value => {
    window.location.hash = '#executorInvitation=' + value;
    get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
    await render();
    expect(byText('Принять приглашение')).toBeUndefined();
    expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('Ссылка приглашения повреждена');
    expect(post).not.toHaveBeenCalled();
  },
);

it('сохраняет приглашение при входе и отправляет токен только по подтверждению', async () => {
  const token = 'D'.repeat(43);
  window.location.hash = '#secretaryInvitation=' + token;
  const stored = mockSessionStorage();
  get.mockRejectedValueOnce(guest).mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  await render();
  expect(window.history.replaceState).toHaveBeenCalledWith(undefined, '', '/profile');
  expect(post).not.toHaveBeenCalled();
  expect(byText('Принять приглашение')).toBeUndefined();
  expect(byText('Создать аккаунт')).toBeDefined();
  expect(stored.get('secretaryInvitation')).toBe(token);
  await sendForm({ login: 'viewer@example.test', password: 'test-password' });
  expect(post).toHaveBeenCalledTimes(1);
  post.mockResolvedValueOnce({ eventId: 'cup' });
  get.mockResolvedValueOnce({ items: [{ eventId: 'cup', isPublished: true }] });
  await act(async () => { byText('Принять приглашение').props.onClick(); });
  expect(post).toHaveBeenLastCalledWith('/v1/me/secretary-invitations/accept', { token });
  expect(mockPush).toHaveBeenCalledWith('/dashboard/events/cup/secretary');
  expect(stored.size).toBe(0);
});

it('после принятия назначения в черновик остаётся в профиле до публикации', async () => {
  window.location.hash = '#secretaryInvitation=' + 'C'.repeat(43);
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ items: [{ eventId: 'draft', isPublished: false }] });
  post.mockResolvedValueOnce({ eventId: 'draft' });
  await render();
  await act(async () => { byText('Принять приглашение').props.onClick(); });
  expect(mockPush).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ role: 'status' }).children.join('')).toContain('после публикации');
});

it.each([personal, organization])('открывает только опубликованные назначения в контексте $role', async user => {
  const event = { eventId: 'cup', title: 'Кубок', orgName: 'Клуб', isPublished: true, venues: [{ number: 2 }] };
  get.mockResolvedValueOnce(user).mockResolvedValueOnce(identity).mockResolvedValueOnce({
    items: [event, { ...event, eventId: 'draft', isPublished: false, venues: [] }],
  });
  await render();
  await act(async () => { byText('Мои назначения').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(get).toHaveBeenLastCalledWith('/v1/me/secretary-events', expect.anything());
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary' }).children).toContain('Открыть пульт');
  expect(tree.root.findAllByProps({ href: '/dashboard/events/draft/secretary' })).toHaveLength(0);
});
afterAll(() => jest.restoreAllMocks());

async function render({ panel, options }: { panel?: boolean; options?: Parameters<typeof create>[1] } = {}) {
  await act(async () => {
    tree = create(<QueryClientProvider client={client}><ProfileAccount panel={panel} /></QueryClientProvider>, options);
    await jest.advanceTimersByTimeAsync(1);
  });
  await act(async () => { await jest.advanceTimersByTimeAsync(5); });
}

it('предлагает войти гостю, при сбое проверки сессии предлагает повторить', async () => {
  get.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(guest);
  await render();
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  await act(async () => { byText('Повторить').props.onClick(); await jest.advanceTimersByTimeAsync(5); });
  expect(byText('Войти')).toBeDefined();
  expect(tree.root.findByProps({ name: 'password' }).props.type).toBe('password');
  expect(post).not.toHaveBeenCalled();
});

it.each([
  ['superadmin', ['/admin', '/admin/requests', '/admin/feedback', '/admin/capacity', '/admin/ads']],
  ['ad_manager', ['/admin/ads']],
] as const)('после входа показывает %s только его разделы без второго логина', async (role, paths) => {
  get.mockRejectedValueOnce(guest).mockResolvedValue({ sub: 'user', role });
  await render();
  await sendForm({ login: 'staff', password: 'test-password' });
  expect(post).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType('a').map(link => link.props.href)).toEqual(paths.map(path => '/profile/panel?to=' + path));
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/login' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
});

it('показывает служебный ID главного администратора в кабинете группами по три цифры', async () => {
  get.mockResolvedValueOnce({ sub: 'admin', role: 'superadmin', staffId: '000000000000000' });
  await render({ panel: true });
  const lines = tree.root.findAllByType('p').map(node => node.children.join(''));
  expect(lines).toContain('Служебный ID · 000 000 000 000 000');
});

it.each([
  { panel: false, role: 'superadmin', staffId: '000000000000000' },
  { panel: true, role: 'ad_manager', staffId: '000000000000000' },
  { panel: true, role: 'superadmin', staffId: undefined },
])('скрывает служебный ID для $role при panel=$panel и staffId=$staffId', async ({ panel, role, staffId }) => {
  get.mockResolvedValueOnce({ sub: 'staff', role, staffId });
  await render({ panel });
  expect(JSON.stringify(tree.toJSON())).not.toMatch(/Служебный ID|000 000 000 000 000/);
});

it('показывает Студию организации с обычным логином без повторного входа', async () => {
  get.mockResolvedValue({ role: 'org_admin', sub: 'org', orgId: 'org', orgSlug: 'school' });
  await render();
  expect(tree.root.findByProps({ href: '/dashboard' }).children).toContain('Студия');
  for (const href of ['/dashboard/events', '/dashboard/access', '/dashboard/help', '/watch/school']) {
    expect(tree.root.findByProps({ href })).toBeDefined();
  }
  expect(tree.root.findAllByProps({ href: '/admin' })).toHaveLength(0);
  expect(tree.root.findAllByProps({ href: '/admin/ads' })).toHaveLength(0);
  expect(tree.root.findAllByType('form')).toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
});

it('получает явное согласие до запроса профиля и предлагает выбрать контекст', async () => {
  const needsContext = { ...account, needsContextSelection: true };
  get.mockResolvedValueOnce({ ...personal, account: { ...needsContext, needsConsent: true } })
    .mockResolvedValueOnce({ ...personal, account: needsContext });
  await render();
  expect(get).toHaveBeenCalledTimes(1);
  expect(tree.root.findByProps({ type: 'checkbox' }).props.required).toBe(true);
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(post).toHaveBeenCalledWith('/v1/auth/consent', { consent: true, consentVersion: LEGAL.version });
  expect(byText('Личный профиль').props.disabled).toBe(false);
  expect(byText('Школа').props.disabled).toBe(false);
  expect(get).toHaveBeenCalledTimes(2);
});

it('показывает имя и фото, обновляет роль после выбора организации и очищает данные при выходе', async () => {
  let user: typeof personal | null = personal;
  get.mockImplementation(async path => {
    if (path === '/v1/me') return identity;
    if (!user) throw guest;
    return user;
  });
  await render();
  expect(tree.root.findByType('img').props.src).toBe(identity.avatarUrl);
  expect(tree.root.findAllByType('p').some(node => node.children.includes(identity.displayName))).toBe(true);
  expect(tree.root.findAllByProps({ href: '/dashboard' })).toHaveLength(0);
  user = organization;
  await act(async () => { byText('Школа').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/context', { orgId: 'org' });
  expect(tree.root.findByProps({ href: '/dashboard' }).children).toContain('Студия');
  for (const href of ['/dashboard/events', '/dashboard/access', '/dashboard/help', '/watch/school']) {
    expect(tree.root.findByProps({ href })).toBeDefined();
  }
  user = null;
  await act(async () => { byText('Выйти').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/logout', {});
  expect(byText('Войти')).toBeDefined();
  expect(tree.root.findAllByType('img')).toHaveLength(0);
  expect(client.getQueryData(['account-profile', 'a'])).toBeUndefined();
});

async function sendForm(values: Record<string, string>) {
  const data = new FormData();
  const form = tree.root.findByType('form');
  for (const [name, value] of Object.entries(values)) {
    expect(form.findByProps({ name }).type).toBe('input');
    data.set(name, value);
  }
  const formData = jest.spyOn(globalThis, 'FormData').mockImplementation(() => data);
  try {
    await act(async () => {
      form.props.onSubmit({ preventDefault: jest.fn() });
      await jest.advanceTimersByTimeAsync(10);
    });
  } finally {
    formData.mockRestore();
  }
}

it('регистрирует только с явным согласием, не открывает сессию до подтверждения', async () => {
  get.mockRejectedValue(guest);
  await render();
  act(() => byText('Создать аккаунт').props.onClick());
  const form = { email: ' new@example.test ', password: 'test-password', displayName: '  Анна ' };
  expect(tree.root.findByProps({ type: 'checkbox' }).props.required).toBe(true);
  await sendForm(form);
  expect(post).not.toHaveBeenCalled();
  await sendForm({ ...form, consent: 'on' });
  expect(post).toHaveBeenCalledWith('/v1/auth/register', {
    email: 'new@example.test', password: form.password, displayName: 'Анна', consent: true, consentVersion: LEGAL.version,
  });
  expect(tree.root.findByProps({ role: 'status' }).children.join('')).toContain('24 часа');
  expect(byText('Войти')).toBeDefined();
  expect(get.mock.calls.filter(([url]) => url === '/v1/auth/me')).toHaveLength(1);
});

it('показывает ответ формы, даже если на маленьком экране видна только кнопка отправки', async () => {
  get.mockRejectedValue(guest);
  post.mockRejectedValueOnce(guest);
  const scrollIntoView = jest.fn();
  await render({ options: { createNodeMock: ({ type }) => type === 'p' ? { scrollIntoView } : null } });
  expect(scrollIntoView).not.toHaveBeenCalled();
  await sendForm({ login: 'user', password: 'bad-password' });
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  act(() => byText('Создать аккаунт').props.onClick());
  await sendForm({ email: 'new@example.test', displayName: 'Анна', password: 'test-password', consent: 'on' });
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
});

it('убирает токен из адреса, при ошибке даёт повторить подтверждение, затем открывает профиль', async () => {
  const token = 'A'.repeat(43);
  window.location.hash = '#verifyEmail=' + token;
  get.mockRejectedValueOnce(guest).mockResolvedValueOnce({ countries: [] }).mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  post.mockRejectedValueOnce(new ApiRequestError(400, 'INVALID_ACCOUNT_LINK', 'Проверьте пароль'));
  await render();
  expect(window.history.replaceState).toHaveBeenCalledWith(undefined, '', '/profile');
  expect(post).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ name: 'password' }).props).toMatchObject({
    type: 'password', autoComplete: 'current-password', required: true, minLength: 8, maxLength: 72,
  });
  await sendForm({ password: 'bad-password' });
  expect(tree.root.findByProps({ role: 'alert' }).children).toContain('Проверьте пароль');
  await sendForm({ password: 'test-password' });
  expect(post).toHaveBeenLastCalledWith('/v1/auth/verify-email', { token, password: 'test-password' });
  expect(byText('Изменить профиль')).toBeDefined();
});

it('запрашивает восстановление без раскрытия аккаунта, после сброса пароля предлагает вход', async () => {
  get.mockRejectedValue(guest);
  await render();
  act(() => byText('Забыли пароль?').props.onClick());
  await sendForm({ email: ' viewer@example.test ' });
  expect(post).toHaveBeenCalledWith('/v1/auth/forgot-password', { email: 'viewer@example.test' });
  expect(tree.root.findByProps({ role: 'status' }).children.join('')).toContain('Если почта подтверждена');
  const token = 'B'.repeat(43);
  window.location.hash = '#resetPassword=' + token;
  act(() => { window.dispatchEvent(new Event('hashchange')); });
  expect(tree.root.findByProps({ name: 'password' }).props.autoComplete).toBe('new-password');
  await sendForm({ password: 'changed-password' });
  expect(post).toHaveBeenLastCalledWith('/v1/auth/reset-password', { token, password: 'changed-password' });
  expect(byText('Войти')).toBeDefined();
});

it('отклоняет повреждённую ссылку, сохраняет обычный вход', async () => {
  window.location.hash = '#verifyEmail=short';
  get.mockRejectedValue(guest);
  await render();
  expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('Ссылка повреждена');
  expect(byText('Войти')).toBeDefined();
  expect(post).not.toHaveBeenCalled();
});

it('проверяет размер фото до отправки и обновляет имя через профиль текущего аккаунта', async () => {
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...identity, displayName: 'Анна' });
  const put = jest.spyOn(api, 'putForm').mockResolvedValue({});
  const patch = jest.spyOn(api, 'patch').mockResolvedValue({});
  try {
    await render();
    act(() => byText('Изменить профиль').props.onClick());
    const files = [{ type: 'image/png', size: 2 * 1024 * 1024 + 1 }];
    act(() => tree.root.findByProps({ type: 'file' }).props.onChange({ currentTarget: { files } }));
    expect(put).not.toHaveBeenCalled();
    expect(tree.root.findByProps({ role: 'alert' }).children.join('')).toContain('2 МБ');
    await sendForm({ displayName: ' Анна ' });
    expect(patch).toHaveBeenCalledWith('/v1/me', { displayName: 'Анна' });
    expect(tree.root.findAllByType('p').some(node => node.children.includes('Анна'))).toBe(true);
  } finally {
    put.mockRestore();
    patch.mockRestore();
  }
});

it('загружает подписки по запросу и открывает следующие турниры по курсору', async () => {
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ items: [{ id: 'cup', title: 'Кубок', subscribed: true }], nextCursor: 'a/b' })
    .mockResolvedValueOnce({ items: [{ id: 'cup2', title: 'Кубок 2', subscribed: true }], nextCursor: null });
  await render();
  expect(get).toHaveBeenCalledTimes(2);
  await act(async () => { byText('Подписки на турниры').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(tree.root.findByProps({ href: '/events/cup' }).children).toContain('Кубок');
  await act(async () => { byText('Ещё турниры').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(get).toHaveBeenLastCalledWith('/v1/me/event-subscriptions?cursor=a%2Fb', expect.anything());
  expect(tree.root.findByProps({ href: '/events/cup2' }).children).toContain('Кубок 2');
  expect(byText('Ещё турниры')).toBeUndefined();
});

it('возвращает секретаря к исходному приглашению после кода и сохранения резервных кодов', async () => {
  const token = 's'.repeat(43);
  window.location.hash = '#secretaryInvitation=' + token;
  const stored = mockSessionStorage();
  get.mockRejectedValueOnce(guest).mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  post.mockResolvedValueOnce({ challengeId: 'ch', canTrust: true, maskedEmail: 'v***@example.test',
    expiresAt: new Date(Date.now() + 300000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() })
    .mockResolvedValueOnce({ role: 'account', recoveryCodes: ['TEST-BACKUP'] });
  await render();
  await sendForm({ login: 'viewer@example.test', password: 'test-password' });
  expect(byText('Принять приглашение')).toBeUndefined();
  expect(get).toHaveBeenCalledTimes(1);
  await sendForm({ code: '012345' });
  expect(JSON.stringify(tree.toJSON())).toContain('TEST-BACKUP');
  expect(stored.get('secretaryInvitation')).toBe(token);
  await act(async () => { byText('Я сохранил коды').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(byText('Принять приглашение')).toBeDefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain('TEST-BACKUP');
  expect(post).toHaveBeenCalledTimes(2);
});

it('скрывает время миграции старого сеанса и даёт завершить его отдельно', async () => {
  const here = { id: 'here', current: true, clientLabel: 'Safari · iOS', active: true,
    lastSeenAt: new Date().toISOString() };
  const older = { id: 'older', current: false, clientLabel: 'Устройство', active: true,
    detailsPending: true, lastSeenAt: '2026-12-28T05:19:45Z' };
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ devices: [here, older] }).mockResolvedValueOnce({ devices: [here] });
  await render();
  await act(async () => { byText('Безопасность').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  const text = JSON.stringify(tree.toJSON());
  expect(text.match(/Активность/g)).toHaveLength(1);
  expect(text).toContain('Устройство пока неизвестно');
  await act(async () => { byText('Завершить сеанс').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/devices/revoke', { id: 'older' });
  expect(JSON.stringify(tree.toJSON())).not.toContain('Устройство пока неизвестно');
  expect(JSON.stringify(tree.toJSON())).toContain('Safari · iOS');
});

it('в профиле оставляет текущий вход, перед выходом на остальных устройствах запрашивает подтверждение', async () => {
  const here = { id: 'here', current: true, clientLabel: 'Safari · iOS', active: true,
    lastSeenAt: new Date().toISOString(), trustedUntil: new Date(Date.now() + 8e6).toISOString() };
  const away = { id: 'away', clientLabel: 'Chrome · Android', current: false, lastSeenAt: new Date().toISOString(), active: false };
  get.mockResolvedValueOnce(personal).mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ devices: [here, away] }).mockResolvedValueOnce({ devices: [here] });
  await render();
  await act(async () => { byText('Безопасность').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(byText('Подтвердить устройство заново')).toBeDefined();
  expect(byText('Завершить сеанс')).toBeUndefined();
  expect(byText('Отозвать доверие')).toBeDefined();
  act(() => byText('Выйти на всех других устройствах').props.onClick());
  expect(post).not.toHaveBeenCalled();
  await act(async () => { byText('Выйти на остальных').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/devices/revoke-others', {});
  expect(JSON.stringify(tree.toJSON())).not.toContain('Chrome · Android');
  expect(JSON.stringify(tree.toJSON())).toContain('Safari · iOS');
});

it('при потере почты проходит все шаги без досрочного входа и без пересылки старого пароля', async () => {
  get.mockRejectedValue(guest);
  post.mockRejectedValueOnce(new ApiRequestError(503, 'SERVICE_UNAVAILABLE', 'Письмо недоступно'))
    .mockResolvedValueOnce({ grant: 'temporary', expiresAt: new Date(Date.now() + 90_000).toISOString() })
    .mockResolvedValueOnce({ challengeId: 'new', maskedEmail: 'n***@example.test',
      expiresAt: new Date(Date.now() + 300_000).toISOString(), resendAt: new Date(Date.now() + 60_000).toISOString() });
  await render();
  await sendForm({ login: 'old@example.test', password: 'foo' });
  act(() => byText('Нет доступа к почте?').props.onClick());
  await sendForm({ email: 'old@example.test', password: 'foo', recoveryCode: 'TEST' });
  expect(post).toHaveBeenLastCalledWith('/v1/auth/recovery/start', {
    email: 'old@example.test', password: 'foo', recoveryCode: 'TEST',
  });
  await sendForm({ email: 'new@example.test' });
  expect(post).toHaveBeenLastCalledWith('/v1/auth/recovery/address', { grant: 'temporary', email: 'new@example.test' });
  await sendForm({ code: '000100' });
  expect(post).toHaveBeenLastCalledWith('/v1/auth/recovery/confirm', { grant: 'temporary', challengeId: 'new', code: '000100' });
  expect(JSON.stringify(tree.toJSON())).toContain('Почта изменена');
});

it('показывает владельца и клуб, не предлагает завершить во время эфира и позволяет отменить', async () => {
  const club = { orgId: 'org', name: 'Школа', action: 'bind' };
  const root = '/v1/auth/org-link/org/';
  get.mockImplementation(async path => path === '/v1/auth/me'
    ? { role: 'org_admin', orgId: 'org', sub: 'org', organizationSecurity: club } : { busy: true });
  post.mockResolvedValueOnce({ challengeId: 'attempt', maskedEmail: 'v***@example.test',
    expiresAt: new Date(Date.now() + 300000).toISOString(), resendAt: new Date(Date.now() + 60000).toISOString() })
    .mockResolvedValueOnce({ organization: 'Школа', displayName: 'Ирина', busy: true, grant: 'temporary',
      expiresAt: new Date(Date.now() + 900000).toISOString() });
  await render();
  act(() => byText('Привязать почту').props.onClick());
  expect(JSON.stringify(tree.toJSON())).toContain('первым');
  await sendForm({ email: 'v@example.test', password: 'personal', orgPassword: 'common' });
  await sendForm({ code: '000100' });
  expect(post.mock.calls.map(([url]) => url)).toEqual([root + 'start', root + 'verify']);
  expect(JSON.stringify(tree.toJSON())).toContain('Ирина');
  expect(byText('Подтвердить и отключить вход по паролю организации').props.disabled).toBe(true);
  await act(async () => { await byText('Отменить привязку').props.onClick(); });
  expect(post).toHaveBeenLastCalledWith(root + 'cancel', { grant: 'temporary' });
  expect(byText('Привязать почту')).toBeDefined();
});

it('при подтверждении регистрации даёт сохранить первый набор резервных кодов без второго письма', async () => {
  get.mockRejectedValueOnce(guest).mockResolvedValueOnce({ countries: [] }).mockResolvedValueOnce(personal).mockResolvedValueOnce(identity);
  post.mockResolvedValueOnce({ role: 'account', recoveryCodes: ['ONCE-ONLY'] });
  const token = 'V'.repeat(43);
  window.location.hash = '#verifyEmail=' + token;
  await render();
  await sendForm({ password: 'register-pass' });
  expect(JSON.stringify(tree.toJSON())).toContain('ONCE-ONLY');
  await act(async () => { byText('Я сохранил коды').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(tree.toJSON())).not.toContain('ONCE-ONLY');
});

it('предупреждает о включении кода при принятии клуба старым профилем и возвращает ко входу', async () => {
  let accepted = false;
  get.mockImplementation(async path => {
    if (path === '/v1/auth/me') {
      if (accepted) throw guest;
      return { ...personal, hasOwnerInvitations: true };
    }
    if (path === '/v1/auth/owner-invitations') {
      return { invitations: [{ orgId: 'new-club', name: 'Школа', expiresAt: '2027-01-03T13:00:00Z' }] };
    }
    return identity;
  });
  post.mockImplementation(async () => { accepted = true; return { ok: true }; });
  await render();
  expect(JSON.stringify(tree.toJSON())).toContain('После принятия включится вход с кодом');
  await act(async () => { await byText('Стать владельцем').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith('/v1/auth/owner-invitations/new-club/accept', {});
  expect(JSON.stringify(tree.toJSON())).toContain('Приглашение принято');
  expect(byText('Стать владельцем')).toBeUndefined();
  expect(byText('Войти')).toBeDefined();
});
