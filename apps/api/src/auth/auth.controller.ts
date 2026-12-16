import { Body, Controller, Get, Header, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiCookieAuth, ApiForbiddenResponse, ApiHeader,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import type { AccountRequest } from './account-identity';
import { accountState } from './account-sessions.service';
import { clearAuthCookies, REFRESH_COOKIE, refreshTokenFromBody, sessionBody, wantsBodyTokens } from './auth-response';
import { ApiErrorDto } from '../common/api/api-error';
import { CurrentUserDto, LoginDto, LogoutDto, RefreshSessionDto, SessionDto } from './auth.dto';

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
  @ApiForbiddenResponse({ type: ApiErrorDto })
  async login(
    @Req() req: AccountRequest,
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    const result = await this.auth.login(body.login, body.password, body.staffOnly);
    return sessionBody(res, result, wantsBodyTokens(req));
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
    @Req() req: AccountRequest,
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
    return sessionBody(res, result, fromBody.kind === 'ok');
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBody({ type: RefreshSessionDto, required: false })
  @ApiOkResponse({
    type: LogoutDto,
    description: 'Очищает cookies сайта и отзывает сессию аккаунта. Приложение передаёт refreshToken в теле.',
  })
  async logout(
    @Res({ passthrough: true }) res: Response,
    @Req() req?: AccountRequest,
    @Body() body?: RefreshSessionDto,
  ): Promise<LogoutDto> {
    const fromBody = refreshTokenFromBody(body);
    const raw = fromBody.kind === 'ok' ? fromBody.token : req?.cookies?.[REFRESH_COOKIE];
    if (raw) await this.auth.revoke(raw);
    clearAuthCookies(res);
    return { ok: true };
  }

  /**
   * GET /v1/auth/me — текущий пользователь (id, role, orgId/orgSlug).
   * Используется для hydration состояния авторизации в UI.
   */
  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOkResponse({ type: CurrentUserDto })
  @ApiUnauthorizedResponse({
    type: ApiErrorDto,
    headers: {
      'X-Session-Refresh': {
        description: 'При отсутствии cookie сессии сайт может пропустить продление для этого ответа.',
        schema: { type: 'string', enum: ['skip'] },
      },
    },
  })
  me(@Req() req: AccountRequest): CurrentUserDto {
    const { sessionId, jti, ...user } = req.user!;
    return {
      ...user,
      ...(req.accountSession && { account: accountState(req.accountSession.account) }),
      type: user.type === 'access' ? 'access' : undefined,
    };
  }
}
