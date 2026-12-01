import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Request, Response, CookieOptions } from 'express';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { JwtPayload } from './auth.service';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';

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

function accessCookieOpts(): CookieOptions {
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

function pickOrgId(result: { orgId?: string }): string | null {
  return 'orgId' in result && result.orgId ? result.orgId : null;
}

/**
 * Login: токены в JSON только с `X-Client: app`. Без заголовка XSS на сайте
 * не прочитает 90-дневный refresh из ответа (cookie HttpOnly).
 *
 * На /refresh заголовок НЕ учитываем — см. refresh(): иначе XSS с
 * `credentials: 'include'` + подделанным X-Client вытащил бы refresh из cookie
 * в тело ответа. Мобильный клиент получает токены в JSON только если сам
 * прислал refresh в body.
 */
function wantsBodyTokens(req: Request): boolean {
  const raw = req.headers[APP_CLIENT_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim().toLowerCase() === APP_CLIENT_VALUE;
}

/** Body.refreshToken: только непустая строка разумной длины (JWT). */
function refreshTokenFromBody(body: { refreshToken?: unknown }): string {
  const raw = body?.refreshToken;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  // Типичный HS256 JWT ≪ 2 KiB; отсекаем мусор / DoS по телу.
  if (!trimmed || trimmed.length > 4096) return '';
  return trimmed;
}

function sessionBody(
  result: {
    accessToken: string;
    refreshToken: string;
    role: string;
    login: string;
    orgId?: string;
  },
  includeTokens: boolean,
) {
  const base = {
    role: result.role,
    login: result.login,
    orgId: pickOrgId(result),
  };
  if (!includeTokens) return base;
  return {
    ...base,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
  };
}

@Controller('v1/auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Req() req: Request,
    @Body() body: { login: string; password: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(body.login, body.password);
    const includeTokens = wantsBodyTokens(req);
    // Приложению токены только в JSON: Set-Cookie заполнил бы cookie jar
    // (Ktor HttpCookies / OkHttp CookieJar) и на следующем refresh cookie
    // конкурировала бы с body.
    if (!includeTokens) {
      res.cookie(ACCESS_COOKIE, result.accessToken, accessCookieOpts());
      res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOpts());
    }
    return sessionBody(result, includeTokens);
  }

  /**
   * POST /v1/auth/refresh — body.refreshToken (мобильный) или cookie
   * (сайт). Rotation: новая пара access+refresh. Без валидного refresh — 401.
   *
   * Токены в JSON — только если refresh взят из body. `X-Client` не влияет
   * (иначе XSS с credentials:include вытащил бы HttpOnly refresh в ответ).
   * Cookie не ставим, когда отдаём токены в JSON — иначе jar на следующем
   * запросе снова прислал бы cookie.
   */
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Body() body: { refreshToken?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const fromCookie = (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? '';
    const fromBody = refreshTokenFromBody(body);
    // Body первым: у приложения с cookie jar на refresh уходят и cookie, и body.
    // Cookie-first тогда блокировал бы JSON-ответ. Сайт body не шлёт.
    // XSS с одной cookie без валидного body.refreshToken токенов в JSON не получит.
    const raw = fromBody || fromCookie;
    if (!raw) throw new UnauthorizedException('No refresh token');
    const result = await this.auth.refresh(raw);
    const bodyOnly = Boolean(fromBody);
    if (!bodyOnly) {
      res.cookie(ACCESS_COOKIE, result.accessToken, accessCookieOpts());
      res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOpts());
    }
    return sessionBody(result, bodyOnly);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    const clearOpts: CookieOptions = {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure(),
      path: '/',
    };
    res.clearCookie(ACCESS_COOKIE, clearOpts);
    res.clearCookie(REFRESH_COOKIE, clearOpts);
    return { ok: true };
  }

  /**
   * GET /v1/auth/me — текущий пользователь (id, role, orgId/orgSlug).
   * Используется для hydration состояния авторизации в UI.
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: JwtPayload) {
    return user;
  }
}
