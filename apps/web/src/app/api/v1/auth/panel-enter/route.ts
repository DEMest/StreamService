import { API_UPSTREAM } from '@/lib/server-api';
import type { ApiSchemas } from '@/lib/api';

// Только кабинет может поставить собственные host-only cookie. Браузер
// отправляет сюда одноразовый код с основного сайта, без пароля и JWT.
export async function POST(request: Request) {
  const site = process.env.SITE_URL?.trim();
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  const main = site && URL.canParse(site) ? new URL(site) : null;
  if (main?.protocol !== 'https:') return new Response(null, { status: 503 });
  const role = host === 'admin.' + main.host ? 'superadmin' : host === 'ads.' + main.host ? 'ad_manager' : null;
  // На ads. также разрешён прямой вход суперадмина.
  const fromAds = role === 'superadmin' && origin === 'https://ads.' + main.host;
  if (!role || !origin || (origin !== main.origin && !fromAds)) return new Response(null, { status: 403 });

  const headers = new Headers({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Cache-Control': 'private, no-store',
  });
  const ticket = await request.text();
  if (!/^[\w-]{43}$/.test(ticket)) return new Response(null, { status: 400, headers });
  const session = await fetch(API_UPSTREAM + '/v1/auth/panel-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, role } satisfies ApiSchemas['PanelSessionDto']),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!session.ok) return new Response(null, { status: session.status, headers });
  const cookies = session.headers.getSetCookie();
  if (!cookies.some(c => c.startsWith('access_token=')) || !cookies.some(c => c.startsWith('refresh_token='))) {
    return new Response(null, { status: 502, headers });
  }
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 204, headers });
}
