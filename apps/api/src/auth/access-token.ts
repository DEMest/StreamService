/** Заголовок, которым приложение просит access/refresh в JSON (login). */
export const APP_CLIENT_HEADER = 'x-client';
export const APP_CLIENT_VALUE = 'app';

/** Формат access/refresh, который выдаёт AuthService. */
const JWT_COMPACT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function isJwtCompact(token: string): boolean {
  return JWT_COMPACT.test(token);
}

/**
 * Access JWT: Authorization Bearer, иначе cookie.
 * Query не читаем — токен не должен попадать в логи прокси.
 * Битый Bearer не откатываем на cookie.
 */
export function extractHttpAccessToken(req: {
  headers?: { authorization?: string };
  cookies?: Record<string, string | undefined>;
}): string | undefined {
  const header = req.headers?.authorization;
  if (typeof header === 'string' && header.trim() !== '') {
    const fromHeader = bearerFromAuthorization(header);
    if (fromHeader) return fromHeader;
    if (/^Bearer\b/i.test(header.trim())) return undefined;
  }
  const fromCookie = req.cookies?.['access_token'];
  return fromCookie || undefined;
}

/**
 * Access JWT для Socket.io: `auth.token` или Authorization.
 * Query не читаем — как в HTTP.
 */
export function extractSocketAccessToken(handshake: {
  auth?: Record<string, unknown>;
  headers?: { authorization?: string | string[] };
}): string | undefined {
  const authToken = handshake.auth?.token;
  if (typeof authToken === 'string') {
    const trimmed = authToken.trim();
    if (trimmed) return isJwtCompact(trimmed) ? trimmed : undefined;
  }
  const raw = handshake.headers?.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  return bearerFromAuthorization(header);
}

/** `Bearer` + JWT compact целиком — без хвоста после токена. */
export function bearerFromAuthorization(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const m = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header.trim());
  return m?.[1];
}
