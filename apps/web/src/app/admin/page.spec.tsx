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

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-15T12:00:00Z') });
  client = new QueryClient();
  jest.spyOn(api, 'get').mockResolvedValue([
    { id: '1', name: 'Клуб', slug: 'club', isActive: true, secretaryUntil: null },
    { id: '2', name: 'Школа', slug: 'school', isActive: true, secretaryUntil: '2027-01-01T00:00:00.000Z' },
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
