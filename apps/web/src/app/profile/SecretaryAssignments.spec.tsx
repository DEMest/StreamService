import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SecretaryRequests } from '@/components/dashboard/secretary/SecretaryRequests';
import { api } from '@/lib/api';
import { SecretaryInbox, SecretaryInvitation } from './SecretaryAssignments';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');
const applicant = { displayName: 'Анна', publicId: '643112611222333', orgName: 'Клуб', expiresAt: '2026-12-29T15:00:00Z' };
const item = { ...applicant, id: 'one', title: 'Кубок', venueNumbers: [2, 4], awaitingApproval: false };
const path = '/v1/me/secretary-invitations';
const byText = (text: string) => tree.root.findAllByType('button').find(node => node.children.includes(text))!;
const stored = new Map<string, string>();
let tree: ReactTestRenderer;
let client: QueryClient;

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  get.mockReset();
  post.mockReset().mockResolvedValue(undefined);
  stored.clear();
  Object.assign(globalThis, {
    sessionStorage: { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored), removeItem: stored.delete.bind(stored) },
    window: Object.assign(new EventTarget(), { location: { pathname: '/profile', hash: '', search: '' }, history: { replaceState: jest.fn() } }),
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render(element: React.ReactElement) {
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
    await jest.advanceTimersByTimeAsync(10);
  });
}

it('чистит фрагмент, показывает организацию, отправляет заявку только после явного действия', async () => {
  const token = 's'.repeat(43);
  window.location.hash = '#secretaryApplication=' + token;
  post.mockResolvedValueOnce(applicant);
  await render(<SecretaryInvitation signedIn accountId="a" />);
  expect(window.history.replaceState).toHaveBeenCalledWith(undefined, '', '/profile');
  expect(stored.get('secretaryApplication')).toBe(token);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(path + '/preview', { token }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(JSON.stringify(tree.toJSON())).toContain(applicant.orgName);
  expect(byText('Принять приглашение')).toBeUndefined();
  await act(async () => byText('Отправить заявку').props.onClick());
  expect(post).toHaveBeenLastCalledWith(path + '/apply', { token });
  expect(stored.size).toBe(0);
  expect(JSON.stringify(tree.toJSON())).toContain('Ждёт подтверждения');
});

it('не отправляет токен из ссылки с неоднозначным действием', async () => {
  window.location.hash = '#secretaryApplication=' + 's'.repeat(43) + '&secretaryInvitation=' + 'e'.repeat(43);
  await render(<SecretaryInvitation signedIn accountId="a" />);
  expect(post).not.toHaveBeenCalled();
  expect(byText('Принять приглашение')).toBeUndefined();
  expect(byText('Отправить заявку')).toBeUndefined();
  expect(stored.size).toBe(0);
});

it('после получения ID сохраняет ссылку без хранилища и даёт повторить просмотр после сбоя', async () => {
  const token = 'r'.repeat(43);
  window.location.hash = '#secretaryApplication=' + token;
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(applicant);
  await render(<SecretaryInvitation signedIn accountId="a" needsPublicId />);
  expect(post).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain('ID появится автоматически');
  window.location.hash = '';
  await act(async () => tree.update(<QueryClientProvider client={client}>
    <SecretaryInvitation signedIn accountId="a" />
  </QueryClientProvider>));
  expect(post).toHaveBeenCalledTimes(1);
  expect(byText('Отправить заявку')).toBeUndefined();
  await act(async () => byText('Повторить').props.onClick());
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(path + '/preview', { token }, expect.anything());
  expect(byText('Отправить заявку')).toBeDefined();
});

it('до загрузки личного профиля не предлагает принять письмо секретарю', async () => {
  window.location.hash = '#secretaryInvitation=' + 'e'.repeat(43);
  get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(applicant);
  await render(<SecretaryInvitation signedIn accountId="a" />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(byText('Принять приглашение')).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
  await act(async () => { byText('Повторить').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(JSON.stringify(tree.toJSON())).toContain(applicant.displayName);
  expect(byText('Принять приглашение')).toBeDefined();
});

it.each([['Принять', 'accept'], ['Отклонить', 'decline']])('адресное приглашение в профиле · %s', async (label, action) => {
  get.mockResolvedValueOnce({ items: [item] }).mockResolvedValue({ items: [] });
  await render(<SecretaryInbox accountId="a" />);
  expect(get).toHaveBeenCalledWith(path, expect.anything());
  expect(JSON.stringify(tree.toJSON())).toContain('2, 4');
  expect(JSON.stringify(tree.toJSON())).toContain('Анна');
  expect(JSON.stringify(tree.toJSON())).toContain(item.title);
  await act(async () => { byText(label).props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith(path + '/one/' + action);
  expect(byText('Принять')).toBeUndefined();
});

it('по заявке можно только отозвать запрос и дождаться подтверждения', async () => {
  get.mockResolvedValueOnce({ items: [{ ...item, awaitingApproval: true }] }).mockResolvedValue({ items: [] });
  await render(<SecretaryInbox accountId="a" />);
  expect(byText('Принять')).toBeUndefined();
  expect(JSON.stringify(tree.toJSON())).not.toContain(item.title);
  await act(async () => { byText('Отозвать заявку').props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(post).toHaveBeenCalledWith(path + '/one/decline');
});

it('в Доступах ведёт организатора к нужному турниру для подтверждения', async () => {
  get.mockResolvedValue({ items: [{ ...item, eventId: 'cup', awaitingApproval: true }] });
  await render(<SecretaryRequests />);
  expect(get).toHaveBeenCalledWith('/v1/org/secretary-requests', expect.anything());
  expect(tree.root.findByProps({ href: '/dashboard/events/cup/secretary#access' })).toBeDefined();
});
