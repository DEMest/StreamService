import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { InvitationQR, profileNumber } from '@/components/InvitationRecipient';
import { PublicProfile } from '../u/[id]/PublicProfile';
import { ProfileNumber } from './ProfileNumber';

const publicId = '051112648271931';
const origin = 'https://example.test';
const link = origin + '/u/' + publicId;
const account = { id: 'personal', publicId, publicProfile: false, displayName: 'Анна', avatarUrl: null, email: 'a@example.test' };
const writeText = jest.fn();
const button = (text: string) => tree!.root.findAllByType('button').find(node => node.children.includes(text))!;
const printed = () => JSON.stringify(tree!.toJSON());
const advance = async () => act(async () => { await jest.advanceTimersByTimeAsync(20); });
let client: QueryClient;
let tree: ReactTestRenderer | undefined;
const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

beforeEach(() => {
  jest.useFakeTimers();
  client = new QueryClient();
  Object.assign(globalThis, { window: { location: { origin } } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText } } });
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  client.clear();
  jest.useRealTimers();
  jest.restoreAllMocks();
  writeText.mockReset();
  Reflect.deleteProperty(globalThis, 'window');
  if (original) Object.defineProperty(globalThis, 'navigator', original);
  else Reflect.deleteProperty(globalThis, 'navigator');
});

it('принимает номер с пробелами и ссылку только на профиль этого сайта', () => {
  expect(profileNumber('051 112 648 271 931')).toBe(publicId);
  expect(profileNumber(link)).toBe(publicId);
  expect(profileNumber('/u/' + publicId)).toBe(publicId);
  for (const other of [link + '?token=x', link + '#secret', link.replace('example', 'another'),
    origin + '/profile#executorInvitation=x', link.slice(0, -1), '051 112 648 271 93']) {
    expect(profileNumber(other)).toBeUndefined();
  }
});

it('копирует ID с ведущим нулём, требует явное подтверждение и убирает скрытый профиль из кэша', async () => {
  const put = jest.spyOn(api, 'put').mockResolvedValue(undefined);
  client.setQueryData(['public-profile', publicId], { publicId });
  const render = (publicProfile: boolean) => <QueryClientProvider client={client}>
    <ProfileNumber profile={{ ...account, publicProfile }} />
  </QueryClientProvider>;
  act(() => { tree = create(render(false)); });
  expect(printed()).toContain('051 112 648 271 931');
  expect(button('Скопировать ссылку')).toBeUndefined();
  await act(async () => { button('Скопировать ID').props.onClick(); });
  expect(writeText).toHaveBeenCalledWith(publicId);
  act(() => button('Открыть профиль').props.onClick());
  expect(button('Опубликовать профиль').props.disabled).toBe(true);
  act(() => tree!.root.findByProps({ type: 'checkbox' }).props.onChange({ target: { checked: true } }));
  await act(async () => { button('Опубликовать профиль').props.onClick(); });
  expect(put).toHaveBeenCalledWith('/v1/me/visibility', { publicId, visible: true, adult: true });
  expect(client.getQueryData(['public-profile', publicId])).toBeUndefined();
  act(() => tree!.update(render(true)));
  act(() => button('QR и видимость').props.onClick());
  expect(tree!.root.findByType(InvitationQR).props.link).toBe(link);
  await act(async () => { button('Скопировать ссылку').props.onClick(); });
  expect(writeText).toHaveBeenLastCalledWith(link);
  await act(async () => { button('Закрыть профиль').props.onClick(); });
  expect(put).toHaveBeenLastCalledWith('/v1/me/visibility', { publicId, visible: false, adult: false });
});

it('у гостя при сетевой ошибке есть повтор, после закрытия профиля имя не показывается', async () => {
  const get = jest.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ displayName: account.displayName, avatarUrl: null, publicId })
    .mockRejectedValueOnce(new ApiRequestError(404, undefined, 'Закрыт'));
  act(() => { tree = create(<QueryClientProvider client={client}><PublicProfile id={publicId} /></QueryClientProvider>); });
  await advance();
  expect(printed()).toContain('Не удалось открыть профиль');
  act(() => button('Повторить').props.onClick());
  await advance();
  expect(get).toHaveBeenLastCalledWith('/v1/public/profiles/' + publicId, expect.anything());
  expect(printed()).toContain('Анна');
  expect(printed()).not.toContain(account.email);
  await act(async () => { await client.invalidateQueries({ queryKey: ['public-profile', publicId] }); });
  await advance();
  expect(printed()).toContain('Профиль недоступен');
  expect(printed()).not.toContain('Анна');
});
