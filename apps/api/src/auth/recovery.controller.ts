import { BadRequestException, Body, Controller, Header, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AccountRequest } from './account-identity';
import { accessCookieOpts, wantsBodyTokens } from './auth-response';
import { LogoutDto } from './auth.dto';
import { secretToken } from './email-codes.service';
import { ChallengeDto, VerifyCodeDto } from './email-login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  BeginChangeDto, ConfirmAddressDto, GrantDto, NewAddressDto, RecoveryCodesDto,
  RecoveryStartDto, ResendAddressDto, ResendChangeDto,
} from './recovery.dto';
import { RecoveryService } from './recovery.service';

function recoveryClient(req: AccountRequest, res?: Response) {
  if (wantsBodyTokens(req)) return 'app';
  const nonce = res ? secretToken() : req.cookies?.recovery_attempt;
  if (!nonce) throw new BadRequestException('Продолжите в исходном браузере');
  if (res) res.cookie('recovery_attempt', nonce, { ...accessCookieOpts(), maxAge: 15 * 60_000 });
  return 'web:' + nonce;
}

@ApiTags('auth')
@Controller('v1/auth/recovery')
export class RecoveryController {
  constructor(private readonly recovery: RecoveryService) {}

  @Post('begin')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('accessCookie')
  @ApiBearerAuth()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  begin(@Req() req: AccountRequest, @Body() input: BeginChangeDto) {
    return this.recovery.begin(req, input);
  }

  @Post('resend')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('accessCookie')
  @ApiBearerAuth()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resend(@Req() req: AccountRequest, @Body() input: ResendChangeDto) {
    return this.recovery.resend(req, input);
  }

  @Post('codes')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('accessCookie')
  @ApiBearerAuth()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: RecoveryCodesDto })
  rotate(@Req() req: AccountRequest, @Body() input: VerifyCodeDto) {
    return this.recovery.rotate(req, input);
  }

  @Post('change')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('accessCookie')
  @ApiBearerAuth()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: GrantDto })
  change(@Req() req: AccountRequest, @Body() input: VerifyCodeDto, @Res({ passthrough: true }) res: Response) {
    return this.recovery.change(req, input, recoveryClient(req, res));
  }

  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: GrantDto })
  start(@Req() req: AccountRequest, @Body() input: RecoveryStartDto, @Res({ passthrough: true }) res: Response) {
    return this.recovery.start(input, recoveryClient(req, res));
  }

  @Post('address')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  address(@Req() req: AccountRequest, @Body() input: NewAddressDto) {
    return this.recovery.address(input, recoveryClient(req));
  }

  @Post('resend-address')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resendAddress(@Req() req: AccountRequest, @Body() input: ResendAddressDto) {
    return this.recovery.resendAddress(input, recoveryClient(req));
  }

  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: LogoutDto })
  confirm(@Req() req: AccountRequest, @Body() input: ConfirmAddressDto) {
    return this.recovery.confirm(input, recoveryClient(req));
  }
}
