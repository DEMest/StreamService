import { api } from './api';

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
