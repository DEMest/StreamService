import { Body, Controller, Get, Header, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiAcceptedResponse, ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth,
  ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiServiceUnavailableResponse, ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { ApiErrorDto } from '../common/api/api-error';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE, bearerFromAuthorization } from './access-token';
import { requireAccountSession, verifiedAccount, type AccountRequest } from './account-identity';
import { accountIdOptions } from './account-id-options';
import { suggestedCountry } from './geo-country';
import {
  AccountConsentDto, AccountContextDto, AccountEmailDto, AccountIdOptionsDto, AccountIdResultDto,
  AccountIdSelectionDto, AccountPasswordLinkDto, AccountRegistrationDto, AccountStateDto, AccountVerificationDto,
} from './account.dto';
import { AccountService } from './account.service';
import { AccountSessionsService } from './account-sessions.service';
import { sessionBody, wantsBodyTokens } from './auth-response';
import { LogoutDto, SessionDto } from './auth.dto';
import { JwtAuthGuard } from './jwt-auth.guard';

@ApiTags('auth')
@Controller('v1/auth')
export class AccountAuthController {
  constructor(
    private readonly accounts: AccountService,
    private readonly sessions: AccountSessionsService,
  ) {}

  @Post('register')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: LogoutDto, description: 'Ответ одинаков для нового и существующего адреса.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  async register(@Body() body: AccountRegistrationDto): Promise<LogoutDto> {
    await this.accounts.register(body);
    return { ok: true };
  }

  @Get('id-countries')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: AccountIdOptionsDto })
  async idCountries(@Req() req: AccountRequest): Promise<AccountIdOptionsDto> {
    return accountIdOptions(await suggestedCountry(req));
  }

  @Post('public-id')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOkResponse({ type: AccountIdResultDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  async assignId(@Req() req: AccountRequest, @Body() input: AccountIdSelectionDto): Promise<AccountIdResultDto> {
    return this.accounts.assignId(verifiedAccount(req), input);
  }

  @Post('verify-email')
  @HttpCode(200)
  @ApiHeader({ name: APP_CLIENT_HEADER, required: false, schema: { type: 'string', enum: [APP_CLIENT_VALUE] } })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  @ApiOkResponse({ type: SessionDto, description: 'Подтверждает ссылку с паролем регистрации и открывает сессию.' })
  async verifyEmail(
    @Req() req: AccountRequest,
    @Body() body: AccountVerificationDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    return sessionBody(res, await this.accounts.verifyEmail(body), wantsBodyTokens(req));
  }

  @Post('forgot-password')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: LogoutDto, description: 'Ответ одинаков для всех адресов.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  async forgotPassword(@Body() body: AccountEmailDto): Promise<LogoutDto> {
    await this.accounts.forgotPassword(body.email);
    return { ok: true };
  }

  @Post('reset-password')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto, description: 'Меняет пароль и завершает все сессии аккаунта.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  async resetPassword(@Body() body: AccountPasswordLinkDto): Promise<LogoutDto> {
    await this.accounts.resetPassword(body);
    return { ok: true };
  }

  @Post('consent')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOkResponse({ type: AccountStateDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  async consent(@Req() req: AccountRequest, @Body() body: AccountConsentDto): Promise<AccountStateDto> {
    return this.accounts.acceptConsent(requireAccountSession(req), body);
  }

  @Post('context')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOkResponse({ type: SessionDto, description: 'Запоминает выбор и обновляет access JWT текущей сессии.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async context(
    @Req() req: AccountRequest,
    @Body() body: AccountContextDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    const result = await this.sessions.selectContext(requireAccountSession(req), body.orgId);
    return sessionBody(res, result, !!bearerFromAuthorization(req.headers.authorization));
  }
}
