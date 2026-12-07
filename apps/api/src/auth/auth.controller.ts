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

/** path/secure как у Set-Cookie, иначе браузер не снимет cookie. */
function clearAuthCookies(res: Response) {
  const clearOpts: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
  };
  res.clearCookie(ACCESS_COOKIE, clearOpts);
  res.clearCookie(REFRESH_COOKIE, clearOpts);
}

function pickOrgId(result: { orgId?: string }): string | null {
  return 'orgId' in result && result.orgId ? result.orgId : null;
}

/** Login: токены в JSON только с `X-Client: app` (иначе XSS читал бы refresh из ответа). */
function wantsBodyTokens(req: Request): boolean {
  const raw = req.headers[APP_CLIENT_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim().toLowerCase() === APP_CLIENT_VALUE;
}

/**
 * absent — поля нет (сайт на cookie); invalid — битое значение (401, без cookie);
 * ok — строка для refresh.
 */
function refreshTokenFromBody(
  body: { refreshToken?: unknown },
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
    // Приложению — только JSON; clearCookie убирает jar от web-сессии.
    if (includeTokens) {
      clearAuthCookies(res);
    } else {
      res.cookie(ACCESS_COOKIE, result.accessToken, accessCookieOpts());
      res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOpts());
    }
    return sessionBody(result, includeTokens);
  }

  /**
   * Refresh из body (приложение) или cookie (сайт).
   * Токены в JSON — только если refresh пришёл из body; X-Client не влияет.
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
    // Body первым (cookie jar шлёт оба). Битый body → 401, без отката на cookie.
    if (fromBody.kind === 'invalid') {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const raw = fromBody.kind === 'ok' ? fromBody.token : fromCookie;
    if (!raw) throw new UnauthorizedException('No refresh token');
    const result = await this.auth.refresh(raw);
    const bodyOnly = fromBody.kind === 'ok';
    if (bodyOnly) {
      clearAuthCookies(res);
    } else {
      res.cookie(ACCESS_COOKIE, result.accessToken, accessCookieOpts());
      res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOpts());
    }
    return sessionBody(result, bodyOnly);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    clearAuthCookies(res);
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
