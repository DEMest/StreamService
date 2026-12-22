import { createHmac, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

const secret = randomBytes(32).toString('hex');
beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, JWT_SECRET: secret });
});
afterEach(() => jest.restoreAllMocks());

function accessCookie(role: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = `${encode({ alg: 'HS256' })}.${encode({ role, exp: Math.floor(Date.now() / 1000) + 60 })}`;
  const signature = createHmac('sha256', secret).update(data).digest('base64url');
  return `access_token=${data}.${signature}`;
}

it.each([
  ['admin.example.test/admin', 'org_admin'],
  ['admin.example.test/admin/capacity', 'account'],
  ['ads.example.test/admin/ads', 'org_admin'],
  ['ads.example.test/admin/ads', 'account'],
])('оставляет вход на том же домене для %s с ролью %s', async (path, role) => {
  const url = new URL(`https://${path}`);
  const res = await middleware(new NextRequest(url, { headers: { cookie: accessCookie(role) } }));
  expect(res.status).toBe(307);
  expect(res.headers.get('location')).toBe(`${url.origin}/login`);
  expect(res.headers.has('set-cookie')).toBe(false);
});

it('проверяет роль после обновления сессии и сохраняет новые cookies при переходе на вход', async () => {
  const cookie = accessCookie('org_admin');
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {
    headers: { 'set-cookie': `${cookie}; HttpOnly; Path=/` },
  }));
  const res = await middleware(new NextRequest('https://admin.example.test/admin', {
    headers: { cookie: 'refresh_token=fixture' },
  }));
  expect(res.headers.get('location')).toBe('https://admin.example.test/login');
  expect(res.headers.get('set-cookie')).toContain(cookie);
});

it.each([
  ['/admin', 'superadmin', null],
  ['/admin/ads', 'superadmin', null],
  ['/admin/ads', 'ad_manager', null],
  ['/admin/profile', 'superadmin', null],
  ['/admin/ads/profile', 'ad_manager', null],
  ['/admin/profile', 'ad_manager', '/admin/ads'],
  ['/admin', 'ad_manager', '/admin/ads'],
  ['/dashboard', 'org_admin', null],
  ['/dashboard', 'superadmin', '/profile'],
  ['/dashboard/events/cup-12/secretary', 'account', null],
  ['/dashboard/events/cup-12/secretary', 'org_admin', null],
  ['/dashboard/events/cup-12/secretary', 'ad_manager', '/profile'],
  ['/dashboard/events/cup-12/secretary/history', 'account', '/'],
  ['/dashboard/events/cup-12/secretary-admin', 'account', '/'],
  ['/dashboard/events/new/secretary', 'account', '/'],
  ['/dashboard/events', 'account', null],
  ['/dashboard/events/cup-12', 'account', null],
  ['/dashboard/events/new', 'account', '/'],
  ['/dashboard/scoreboard', 'account', null],
  ['/dashboard/scoreboard/admin', 'account', '/'],
  ['/dashboard/streams/cup-12', 'account', null],
  ['/dashboard/channels', 'account', null],
  ['/dashboard/streams/cup-12/edit', 'account', '/'],
  ['/dashboard/access', 'account', '/'],
  ['/dashboard/access', 'org_admin', null],
  ['/dashboard/channels', 'org_admin', '/dashboard'],
  ['/dashboard', 'account', '/'],
])('сохраняет переход из %s для %s', async (path, role, target) => {
  const origin = 'https://example.test';
  const res = await middleware(new NextRequest(origin + path, { headers: { cookie: accessCookie(role) } }));
  expect(res.headers.get('location')).toBe(target && origin + target);
  expect(res.status).toBe(target ? 307 : 200);
});

it('возвращает гостя к конкретному пульту через вход без параметров запроса', async () => {
  const path = '/dashboard/events/cup-12/secretary';
  const res = await middleware(new NextRequest(`https://example.test${path}?source=old`));
  expect(res.headers.get('location')).toBe(`https://example.test/login?next=${encodeURIComponent(path)}`);
});
