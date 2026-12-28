import { Body, Controller, Get, Header, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AccountRequest } from './account-identity';
import { LogoutDto } from './auth.dto';
import { ChallengeDto, ChallengeIdDto, VerifyCodeDto } from './email-login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OwnershipGrantDto, OwnershipStatusDto, StartOwnershipDto } from './ownership.dto';
import { OwnershipService } from './ownership.service';
import { GrantInputDto } from './recovery.dto';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

@ApiTags('auth')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
@Controller('v1/auth/org-link/:orgId')
export class OwnershipController {
  constructor(private readonly ownership: OwnershipService) {}

  @Get('status')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: OwnershipStatusDto })
  status(@Req() req: AccountRequest, @Param('orgId') orgId: string) {
    return this.ownership.status(req, orgId);
  }

  @Post('start')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  start(@Req() req: AccountRequest, @Param('orgId') orgId: string, @Body() input: StartOwnershipDto) {
    return this.ownership.start(req, orgId, input);
  }

  @Post('resend')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resend(@Req() req: AccountRequest, @Param('orgId') orgId: string, @Body() input: ChallengeIdDto) {
    return this.ownership.resend(req, orgId, input.challengeId);
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: OwnershipGrantDto })
  verify(@Req() req: AccountRequest, @Param('orgId') orgId: string, @Body() input: VerifyCodeDto) {
    return this.ownership.verify(req, orgId, input);
  }

  @Post('cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  cancel(@Req() req: AccountRequest, @Param('orgId') orgId: string, @Body() input: GrantInputDto) {
    return this.ownership.cancel(req, orgId, input.grant);
  }

  @Post('finish')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  finish(@Req() req: AccountRequest, @Param('orgId') orgId: string, @Body() input: GrantInputDto) {
    return this.ownership.finish(req, orgId, input.grant);
  }
}
