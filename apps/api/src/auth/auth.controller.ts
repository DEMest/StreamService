import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiCookieAuth, ApiHeader,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Request, Response, CookieOptions } from 'express';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { ApiErrorDto } from '../common/api/api-error';
import { CurrentUserDto, LoginDto, LogoutDto, RefreshSessionDto, SessionDto } from './auth.dto';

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

function sessionBody(
  result: {
    accessToken: string;
    refreshToken: string;
    role: SessionDto['role'];
    login: string;
    orgId?: string;
  },
  includeTokens: boolean,
): SessionDto {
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

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @ApiHeader({ name: APP_CLIENT_HEADER, required: false, schema: { type: 'string', enum: [APP_CLIENT_VALUE] } })
  @ApiOkResponse({
    type: SessionDto,
    description: 'С X-Client: app возвращает оба JWT в JSON. Сайт получает их в HttpOnly-cookie.',
  })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async login(
    @Req() req: Request,
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    const result = await this.auth.login(body.login, body.password);
    const includeTokens = wantsBodyTokens(req);
    if (!includeTokens) {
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
  @ApiOperation({ security: [{ refreshCookie: [] }, {}] })
  @ApiBody({ type: RefreshSessionDto, required: false })
  @ApiOkResponse({
    type: SessionDto,
    description: 'При refreshToken в теле возвращает оба JWT в JSON. При обновлении по cookie выдаёт их только в HttpOnly-cookie.',
  })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  async refresh(
    @Req() req: Request,
    @Body() body: RefreshSessionDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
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
    if (!bodyOnly) {
      res.cookie(ACCESS_COOKIE, result.accessToken, accessCookieOpts());
      res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOpts());
    }
    return sessionBody(result, bodyOnly);
  }

  @Post('logout')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto, description: 'Очищает cookies сайта. Приложение удаляет JWT из хранилища устройства.' })
  logout(@Res({ passthrough: true }) res: Response): LogoutDto {
    clearAuthCookies(res);
    return { ok: true };
  }

  /**
   * GET /v1/auth/me — текущий пользователь (id, role, orgId/orgSlug).
   * Используется для hydration состояния авторизации в UI.
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOkResponse({ type: CurrentUserDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  me(@CurrentUser() user: CurrentUserDto): CurrentUserDto {
    return user;
  }
}
