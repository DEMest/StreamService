import { api, sessionVersion } from './api';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const me = '/v1/auth/me';
const unauthorized = (headers?: HeadersInit) => Response.json({}, { status: 401, headers });

it('не отправляет гостя без cookie на продление сессии даже при первом открытии сайта', async () => {
  const request = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(unauthorized({ 'X-Session-Refresh': 'skip' }))
    .mockResolvedValueOnce(unauthorized());
  await expect(api.get(me)).rejects.toMatchObject({ status: 401 });
  expect(request).toHaveBeenCalledTimes(1);
});

it('при истёкшем входе без подсказки повторяет запрос профиля после продления', async () => {
  const request = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(unauthorized())
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ role: 'account' }));
  await expect(api.get(me)).resolves.toEqual({ role: 'account' });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/auth/me', '/api/v1/auth/refresh', '/api/v1/auth/me',
  ]);
});

it('сигнализирует о смене аккаунта только после выдачи сессии, не повторяет ошибочный код', async () => {
  const request = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ challengeId: 'one' }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ challengeId: 'two' }, { status: 202 }))
    .mockResolvedValueOnce(unauthorized())
    .mockResolvedValueOnce(Response.json({ role: 'account' }))
    .mockResolvedValueOnce(Response.json({ role: 'account' }));
  const version = sessionVersion();
  const post = (action: string) => api.post('/v1/auth/sign-in/' + action, {});
  await post('start');
  await post('resend');
  await expect(post('verify')).rejects.toMatchObject({ status: 401 });
  expect(request).toHaveBeenCalledTimes(3);
  expect(sessionVersion()).toBe(version);
  await post('verify');
  expect(sessionVersion()).toBe(version + 1);
  await post('start');
  expect(sessionVersion()).toBe(version + 2);
});

it('при истечении проверки в Студии дожидается подтверждения, затем повторяет отклонённое действие один раз', async () => {
  const expired = () => Response.json({ code: 'SESSION_CONFIRM_REQUIRED' }, { status: 403 });
  const request = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(unauthorized())
    .mockResolvedValueOnce(expired())
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ saved: true }));
  const target = Object.assign(new EventTarget(), { location: { pathname: '/dashboard', href: '' } });
  Object.assign(globalThis, { window: target });
  const confirm = jest.fn(event => event.detail.complete(true));
  target.addEventListener('auth-session-expired', confirm);
  try {
    await expect(api.post('/v1/org/action', { value: 'черновик' })).resolves.toEqual({ saved: true });
    expect(target.location.href).toBe('');
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/org/action', '/api/v1/auth/refresh', '/api/v1/auth/refresh', '/api/v1/org/action',
    ]);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]?.body).toBe(request.mock.calls[3][1]?.body);
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
});
