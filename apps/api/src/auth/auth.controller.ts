import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, Optional, Post, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiCookieAuth, ApiForbiddenResponse, ApiHeader,
  ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AD_MANAGER_ROLE, AuthService } from './auth.service';
import { OwnershipService } from './ownership.service';
import { clientLabel } from './session-info';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import type { AccountRequest } from './account-identity';
import { accountState } from './account-sessions.service';
import { clearAuthCookies, REFRESH_COOKIE, refreshTokenFromBody, sessionBody, wantsBodyTokens } from './auth-response';
import { ApiErrorDto } from '../common/api/api-error';
import {
  CurrentUserDto, LoginDto, LogoutDto, PanelSessionDto, PanelTicketDto, RefreshSessionDto, SessionDto,
} from './auth.dto';

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(private auth: AuthService, @Optional() private readonly ownership?: OwnershipService) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiHeader({ name: APP_CLIENT_HEADER, required: false, schema: { type: 'string', enum: [APP_CLIENT_VALUE] } })
  @ApiOkResponse({
    type: SessionDto,
    description: 'С X-Client: app возвращает оба JWT в JSON. Сайт получает их в HttpOnly-cookie.',
  })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto, description: 'EMAIL_CODE_REQUIRED для защищённого входа, EMAIL_VERIFICATION_REQUIRED до подтверждения регистрации.' })
  async login(
    @Req() req: AccountRequest,
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    const app = wantsBodyTokens(req);
    const result = await this.auth.login(body.login, body.password, { staffOnly: body.staffOnly, app, label: clientLabel(req) });
    return sessionBody(res, result, app);
  }

  @Post('panel-ticket')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('superadmin', AD_MANAGER_ROLE)
  @ApiOperation({ security: [{ accessCookie: [], refreshCookie: [] }] })
  @ApiOkResponse({ type: PanelTicketDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  panelTicket(@Req() req: AccountRequest): Promise<PanelTicketDto> {
    return this.auth.issuePanelTicket(req.user!, req.cookies?.[REFRESH_COOKIE]);
  }

  @Post('panel-session')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SessionDto, description: 'Сервер кабинета получает JWT только в HttpOnly-cookie.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  async panelSession(
    @Req() req: AccountRequest,
    @Body() body: PanelSessionDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    // Только сервер кабинета проверяет домен и источник перехода. Браузер не должен обходить эту проверку.
    if (req.headers.origin !== undefined || !req.is('application/json')) {
      throw new ForbiddenException('Откройте кабинет из профиля');
    }
    return sessionBody(res, await this.auth.openPanelSession(body), false);
  }

  /**
   * Refresh из body (приложение) или cookie (сайт).
   * Токены в JSON — только если refresh пришёл из body; X-Client не влияет.
   */
  @Post('refresh')
  @ApiHeader({
    name: 'X-Refresh-Request', required: false, schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
    description: 'Идентификатор ротации аккаунта для приложений с refreshToken в теле. Повтор с тем же идентификатором доступен до 10 минут, пока не выполнена следующая ротация.',
  })
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ security: [{ refreshCookie: [] }, {}] })
  @ApiBody({ type: RefreshSessionDto, required: false })
  @ApiOkResponse({
    type: SessionDto,
    description: 'При refreshToken в теле возвращает оба JWT в JSON. При обновлении по cookie выдаёт их только в HttpOnly-cookie.',
  })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto, description: 'SESSION_CONFIRM_REQUIRED после истечения срока проверки.' })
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
    const app = fromBody.kind === 'ok';
    const raw = app ? fromBody.token : fromCookie;
    if (!raw) throw new UnauthorizedException('No refresh token');
    const requestId = app ? req.headers?.['x-refresh-request'] : undefined;
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(requestId))) {
      throw new BadRequestException('Некорректный идентификатор обновления сессии');
    }
    const result = typeof requestId === 'string'
      ? await this.auth.refresh(raw, true, requestId)
      : await this.auth.refresh(raw, app);
    return sessionBody(res, result, app);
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
  @ApiForbiddenResponse({ type: ApiErrorDto, description: 'SESSION_CONFIRM_REQUIRED после истечения срока проверки.' })
  @ApiUnauthorizedResponse({
    type: ApiErrorDto,
    headers: {
      'X-Session-Refresh': {
        description: 'При отсутствии cookie сессии сайт может пропустить продление для этого ответа.',
        schema: { type: 'string', enum: ['skip'] },
      },
    },
  })
  async me(@Req() req: AccountRequest): Promise<CurrentUserDto> {
    const { sessionId, staffSessionId, orgSessionId, jti, ...user } = req.user!;
    return {
      ...user,
      organizationSecurity: await this.ownership?.state(req),
      hasOwnerInvitations: await this.ownership?.invited(req),
      emailLoginRequired: req.accountSession?.account.emailLoginRequired || undefined,
      staffId: user.role === 'superadmin' ? await this.auth.staffId(user.sub) : undefined,
      ...(req.accountSession && { account: accountState(req.accountSession.account) }),
      type: user.type === 'access' ? 'access' : undefined,
    };
  }
}
