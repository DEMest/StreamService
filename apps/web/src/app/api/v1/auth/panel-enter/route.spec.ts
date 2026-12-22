import { POST } from './route';

jest.mock('@/lib/server-api', () => ({ API_UPSTREAM: 'http://api.test' }));

const ticket = 'x'.repeat(43);
const site = 'https://example.test';
let exchange: jest.SpiedFunction<typeof fetch>;

beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, SITE_URL: site });
  exchange = jest.spyOn(globalThis, 'fetch');
});
afterEach(() => jest.restoreAllMocks());

function enter(host: string, origin = site) {
  return POST(new Request('https://' + host + '/api/v1/auth/panel-enter', {
    method: 'POST', headers: { host, origin, 'X-Client': 'app', cookie: 'other=fixture' }, body: ticket,
  }));
}

it.each([
  ['admin.example.test', 'superadmin', site],
  ['admin.example.test', 'superadmin', 'https://ads.example.test'],
  ['ads.example.test', 'ad_manager', site],
])('обменивает код только для роли домена %s и передаёт обе cookie', async (host, role, origin) => {
  const headers = new Headers();
  headers.append('Set-Cookie', 'access_token=access; HttpOnly; Secure; Path=/');
  headers.append('Set-Cookie', 'refresh_token=refresh; HttpOnly; Secure; Path=/');
  exchange.mockResolvedValueOnce(Response.json({ role }, { headers }));
  const res = await enter(host, origin);
  expect(res.status).toBe(204);
  expect(res.headers.getSetCookie()).toEqual(headers.getSetCookie());
  expect(res.headers.get('access-control-allow-origin')).toBe(origin);
  expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  expect(await res.text()).toBe('');
  expect(exchange).toHaveBeenCalledWith('http://api.test/v1/auth/panel-session', expect.objectContaining({
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket, role }),
  }));
});

it.each([
  ['admin.example.test', 'https://external.test'], ['admin.example.test', 'null'],
  ['admin.example.test', 'http://example.test'], ['example.test', site], ['ads.other.test', site],
])('отклоняет запрос к %s от %s до обмена кода', async (host, origin) => {
  const res = await enter(host, origin);
  expect(res.status).toBe(403);
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(exchange).not.toHaveBeenCalled();
});

it('при неполной паре cookie оставляет текущую сессию кабинета без изменений', async () => {
  exchange.mockResolvedValueOnce(Response.json({}, { headers: { 'Set-Cookie': 'access_token=access; HttpOnly' } }));
  const res = await enter('admin.example.test');
  expect(res.status).toBe(502);
  expect(res.headers.has('set-cookie')).toBe(false);
});
