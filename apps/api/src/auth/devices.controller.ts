import { Body, Controller, Get, Header, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOperation, ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AccountRequest } from './account-identity';
import { accessCookieOpts, REFRESH_COOKIE, refreshTokenFromBody, wantsBodyTokens } from './auth-response';
import { LogoutDto, RefreshSessionDto } from './auth.dto';
import { AuthService } from './auth.service';
import { ConfirmDeviceDto, DeviceIdDto, DevicesDto, ResendCheckDto, ResumeSessionDto } from './devices.dto';
import { DevicesService } from './devices.service';
import { ChallengeDto, ChallengeIdDto, VerifyCodeDto } from './email-login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { currentSession, deviceCookie } from './login-identity.service';
import { TRUST_DURATION } from './session-info';

@ApiTags('auth')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@UseGuards(JwtAuthGuard)
@Controller('v1/auth/devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: DevicesDto })
  list(@Req() req: AccountRequest) {
    return this.devices.list(req.user!);
  }

  @Post('revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  async revoke(@Req() req: AccountRequest, @Body() input: DeviceIdDto) {
    await this.devices.revoke(req.user!, input.id);
    return { ok: true };
  }

  @Post('revoke-others')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  async revokeOthers(@Req() req: AccountRequest) {
    await this.devices.revoke(req.user!);
    return { ok: true };
  }

  @Post('forget')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  async forget(@Req() req: AccountRequest, @Res({ passthrough: true }) res: Response) {
    await this.devices.forget(req.user!);
    if (!wantsBodyTokens(req)) {
      res.clearCookie(deviceCookie(currentSession(req.user!).subject), { ...accessCookieOpts(), maxAge: undefined });
    }
    return { ok: true };
  }

  @Post('renew')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  renew(@Req() req: AccountRequest) {
    return this.devices.renew(req.user!);
  }

  @Post('resend')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resend(@Req() req: AccountRequest, @Body() input: ChallengeIdDto) {
    return this.devices.resend(req.user!, input.challengeId);
  }

  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: ConfirmDeviceDto })
  async confirm(@Req() req: AccountRequest, @Body() body: VerifyCodeDto, @Res({ passthrough: true }) res: Response) {
    const deviceToken = await this.devices.confirm(req.user!, body, req);
    if (wantsBodyTokens(req)) return { ok: true, deviceToken };
    res.cookie(deviceCookie(currentSession(req.user!).subject), deviceToken, { ...accessCookieOpts(), maxAge: TRUST_DURATION });
    return { ok: true };
  }
}

@ApiTags('auth')
@Controller('v1/auth/devices')
export class ResumeSessionController {
  constructor(private readonly devices: DevicesService, private readonly auth: AuthService) {}

  private session(req: AccountRequest, input: RefreshSessionDto) {
    const body = refreshTokenFromBody(input);
    return this.auth.verifyRefresh(body.kind === 'ok' ? body.token
      : body.kind === 'absent' ? req.cookies?.[REFRESH_COOKIE] ?? '' : '');
  }

  @Post('recheck')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ security: [{ refreshCookie: [] }, {}] })
  @ApiAcceptedResponse({ type: ChallengeDto })
  async recheck(@Req() req: AccountRequest, @Body() input: RefreshSessionDto) {
    return this.devices.recheck(await this.session(req, input));
  }

  @Post('resend-check')
  @ApiOperation({ security: [{ refreshCookie: [] }, {}] })
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  async resendCheck(@Req() req: AccountRequest, @Body() input: ResendCheckDto) {
    return this.devices.resendCheck(await this.session(req, input), input.challengeId);
  }

  @Post('resume')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ security: [{ refreshCookie: [] }, {}] })
  @ApiOkResponse({ type: LogoutDto })
  async resume(@Req() req: AccountRequest, @Body() input: ResumeSessionDto) {
    return this.devices.resume(await this.session(req, input), input);
  }
}
