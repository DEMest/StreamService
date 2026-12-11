import { Request, Response, CookieOptions } from 'express';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import type { RefreshSessionDto, SessionDto } from './auth.dto';

const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

const ACCESS_MAX_AGE_MS = 60 * 60 * 1000;            // 1 час
const REFRESH_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 дней

/**
 * Флаг Secure для auth cookie. Если задана COOKIE_SECURE — берём её (true/false),
 * иначе fallback по NODE_ENV (production → secure). На HTTP-тест-стенде нужно
 * COOKIE_SECURE=false, иначе браузер молча выкинет cookie и /me будет 401.
 */
function cookieSecure(): boolean {
  const v = process.env.COOKIE_SECURE;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

export function accessCookieOpts(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    maxAge: ACCESS_MAX_AGE_MS,
    path: '/',
  };
}

function refreshCookieOpts(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    maxAge: REFRESH_MAX_AGE_MS,
    path: '/',
  };
}

/** path/secure как у Set-Cookie, иначе браузер не снимет cookie. */
export function clearAuthCookies(res: Response) {
  const clearOpts: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
  };
  res.clearCookie(ACCESS_COOKIE, clearOpts);
  res.clearCookie(REFRESH_COOKIE, clearOpts);
}

/** Login: токены в JSON только с `X-Client: app` (иначе XSS читал бы refresh из ответа). */
export function wantsBodyTokens(req: Request): boolean {
  const raw = req.headers[APP_CLIENT_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim().toLowerCase() === APP_CLIENT_VALUE;
}

/**
 * absent — поля нет (сайт на cookie); invalid — битое значение (401, без cookie);
 * ok — строка для refresh.
 */
export function refreshTokenFromBody(
  body: RefreshSessionDto,
): { kind: 'absent' } | { kind: 'invalid' } | { kind: 'ok'; token: string } {
  if (!body || !('refreshToken' in body) || body.refreshToken === undefined) {
    return { kind: 'absent' };
  }
  const raw = body.refreshToken;
  if (typeof raw !== 'string') return { kind: 'invalid' };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return { kind: 'invalid' };
  return { kind: 'ok', token: trimmed };
}

type SessionResult = Omit<SessionDto, 'orgId'> & { accessToken: string; orgId?: string };

export function sessionBody(res: Response, result: SessionResult, includeTokens: boolean): SessionDto {
  const { accessToken, refreshToken, role, login, orgId, account } = result;
  if (!includeTokens) {
    res.cookie(ACCESS_COOKIE, accessToken, accessCookieOpts());
    if (refreshToken) res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOpts());
  }
  return {
    role,
    login,
    orgId: orgId ?? null,
    ...(account && { account }),
    ...(includeTokens && { accessToken, ...(refreshToken && { refreshToken }) }),
  };
}
