import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { More } from './More';

jest.mock('next/link', () => 'a');
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('next/dynamic', () => () => () => <section aria-label="Загружен инструмент" />);
jest.mock('@/components/FeedbackModal', () => ({ FeedbackModal: () => null }));

const get = jest.spyOn(api, 'get');
const org = { sub: 'org', role: 'org_admin', orgId: 'test' };
const executor = { sub: 'a', role: 'account', account: { hasDelegatedEvents: true } };
const guest = new ApiRequestError(401, undefined, 'Гость');
let client: QueryClient;
let tree: ReactTestRenderer;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  get.mockReset();
});
afterAll(() => get.mockRestore());

async function render(tab: 'menu' | 'covers', session: object) {
  if (session instanceof Error) get.mockRejectedValueOnce(session);
  else get.mockResolvedValueOnce(session);
  await act(async () => {
    tree = create(
      <QueryClientProvider client={client}>
        <More tab={tab} />
      </QueryClientProvider>
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(get).toHaveBeenCalledWith('/v1/auth/me', expect.objectContaining({ signal: expect.anything() }));
  return tree.root;
}

it.each([org, executor])('открывает конструктор в рабочем профиле $role', async (me) => {
  const root = await render('covers', me);
  expect(root.findAllByProps({ 'aria-label': 'Загружен инструмент' })).toHaveLength(1);
});

it.each([
  ['Организатор', org],
  ['Исполнитель', executor],
] as const)('показывает полное название роли «%s» и переход к обложкам в «Ещё»', async (role, me) => {
  const root = await render('menu', me);
  expect(root.findByType('h2').children).toEqual([role]);
  expect(root.findByProps({ href: '/profile' }).children[0]).toBe('Мой профиль');
  expect(root.findAllByType('a').filter((a) => a.props.href === '/more?tab=covers')).toHaveLength(1);
});

it.each([
  ['гость', guest],
  ['зритель', { role: 'account', account: { hasDelegatedEvents: false } }],
  ['требуется согласие', { ...org, account: { needsConsent: true } }],
  ['не выбран профиль', { ...executor, account: { ...executor.account, needsContextSelection: true } }],
  ['рекламодатель', { role: 'ad_manager' }],
  ['ошибка сети', new Error('Offline')],
] as const)('прямая ссылка не открывает обложки по старому кэшу (%s)', async (_, me) => {
  client.setQueryData(['me'], org);
  const root = await render('covers', me);
  expect(root.findAllByProps({ 'aria-label': 'Загружен инструмент' })).toHaveLength(0);
  expect(root.findAllByType('a').filter((a) => a.props.href === '/more?tab=covers')).toHaveLength(0);
  expect(root.findAllByType('a').some((a) => a.props.href === '/more?tab=saved')).toBe(true);
});
