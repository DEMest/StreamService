import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api } from '@/lib/api';
import { AccountAccess } from './AccountAccess';
import { RegistrationCountryHint } from './AccountCountryField';
import { AccountIdSetup } from './AccountIdSetup';

const countries = [{ name: 'Россия', code: '643' }, { name: 'Армения', code: '051' }];
let client: QueryClient;
let tree: ReactTestRenderer;
const get = jest.spyOn(api, 'get');
const post = jest.spyOn(api, 'post');

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-25T00:00:00Z') });
  client = new QueryClient();
  get.mockReset().mockResolvedValue({ suggestedCountry: '643', countries, deadline: '2027-01-30T00:00:00Z' });
  post.mockReset().mockResolvedValue({ publicId: '000112648271939' });
});

afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
afterAll(() => jest.restoreAllMocks());

async function render(child: React.ReactElement) {
  act(() => { tree = create(<QueryClientProvider client={client}>{child}</QueryClientProvider>); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
}

async function submit() {
  const form = new FormData();
  form.set('password', 'example-password');
  form.set('countryCode', tree.root.findByType('select').props.value);
  const mock = jest.spyOn(globalThis, 'FormData').mockImplementation(() => form);
  try {
    await act(async () => {
      tree.root.findByType('form').props.onSubmit({ preventDefault: jest.fn() });
      await jest.advanceTimersByTimeAsync(10);
    });
  } finally {
    mock.mockRestore();
  }
}

it.each([<RegistrationCountryHint key="signup" />, <AccountIdSetup key="transfer" accountId="viewer" />])(
  'показывает источник DB-IP только при подсказке из этой базы %#', async field => {
    get.mockResolvedValueOnce({ countries, suggestedCountry: '051', countrySource: 'db-ip' });
    await render(field);
    const source = tree.root.findByProps({ href: 'https://db-ip.com/' });
    expect(source.props.rel).toContain('noreferrer');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['account-id-countries'] });
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(tree.root.findAllByProps({ href: 'https://db-ip.com/' })).toHaveLength(0);
  },
);

it('показывает подсказку и даёт заменить страну при подтверждении почты', async () => {
  const send = jest.fn();
  await render(<AccountAccess access={{ action: 'verify-email', token: 'token' }} submit={send} change={jest.fn()} />);
  const choose = tree.root.findByType('select');
  expect(choose.props.value).toBe('643');
  expect(JSON.stringify(tree.toJSON())).toContain('год регистрации');
  act(() => choose.props.onChange({ target: { value: '051' } }));
  await submit();
  expect(send).toHaveBeenCalledWith('verify-email', { token: 'token', password: 'example-password', countryCode: '051' });
});

it('показывает срок переноса и позволяет пропустить страну, даже если список недоступен', async () => {
  get.mockRejectedValueOnce(new Error('offline'));
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  await render(<AccountIdSetup accountId="viewer" />);
  const retry = tree.root.findByProps({ role: 'alert' }).findByType('button');
  act(() => tree.root.findByType('select').props.onChange({ target: { value: '000' } }));
  await act(async () => { retry.props.onClick(); await jest.advanceTimersByTimeAsync(10); });
  expect(tree.root.findByType('select').props.value).toBe('000');
  expect(JSON.stringify(tree.toJSON())).toContain('2027');
  await submit();
  expect(post).toHaveBeenCalledWith('/v1/auth/public-id', { accountId: 'viewer', countryCode: '000' });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['account-profile', 'viewer'] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] });
});

it('после срока переноса предлагает только 000 старому аккаунту', async () => {
  get.mockResolvedValueOnce({ countries, suggestedCountry: '643', deadline: '2026-01-01T00:00:00Z' });
  await render(<AccountIdSetup accountId="viewer" />);
  expect(tree.root.findAllByType('option').map(option => option.props.value)).toEqual(['000']);
  await submit();
  expect(post).toHaveBeenCalledWith('/v1/auth/public-id', { accountId: 'viewer', countryCode: '000' });
});
