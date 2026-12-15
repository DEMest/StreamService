import {
  Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Post, Put, Req, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto, EventVenueParamsDto } from '../event/event-feed.dto';
import { secretaryAccount, SecretaryOriginGuard } from './secretary-access-policy';
import {
  SecretaryAcceptInputDto, SecretaryAcceptedDto, SecretaryAccessDto, SecretaryAccountParamsDto, SecretaryAssignmentsDto,
  SecretaryInvitationInputDto, SecretaryInvitationParamsDto, SecretaryProfileInputDto, SecretaryTransferInputDto,
} from './secretary-access.dto';
import { SecretaryAccessService } from './secretary-access.service';

function organizer(req: AccountRequest) {
  const { user } = req;
  if (!user?.orgId) throw new UnauthorizedException('Сессия организации не найдена');
  const accountId = user.accountId && secretaryAccount(req).id;
  return { orgId: user.orgId, actorId: accountId ?? user.sub, byAccount: !!accountId };
}

@ApiTags('secretary-access')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiUnauthorizedResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiConflictResponse({ type: ApiErrorDto })
@Controller('v1')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class SecretaryAccessController {
  constructor(private readonly access: SecretaryAccessService) {}

  @Get('org/events/:eventId/secretaries')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAccessDto })
  list(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<SecretaryAccessDto> {
    return this.access.list(organizer(req), eventId);
  }

  @Put('org/events/:eventId/secretary-profile')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  profile(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: SecretaryProfileInputDto) {
    return this.access.setProfile(organizer(req), eventId, input.profile);
  }

  @Post('org/events/:eventId/secretary-invitations')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Ответ одинаков для нового и существующего адреса.' })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  invite(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: SecretaryInvitationInputDto) {
    return this.access.invite(organizer(req), eventId, input);
  }

  @Delete('org/events/:eventId/secretary-invitations/:id')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  cancel(@Req() req: AccountRequest, @Param() { eventId, id }: SecretaryInvitationParamsDto) {
    return this.access.cancel(organizer(req), eventId, id);
  }

  @Put('org/events/:eventId/venues/:venueId/secretary')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 429, type: ApiErrorDto })
  transfer(@Req() req: AccountRequest, @Param() params: EventVenueParamsDto, @Body() input: SecretaryTransferInputDto) {
    return this.access.transfer(organizer(req), params.eventId, params.venueId, input);
  }

  @Delete('org/events/:eventId/secretaries/:accountId')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  revoke(@Req() req: AccountRequest, @Param() { eventId, accountId }: SecretaryAccountParamsDto) {
    return this.access.revoke(organizer(req), eventId, accountId);
  }

  @Get('me/secretary-events')
  @Roles('account', 'org_admin')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAssignmentsDto })
  assignments(@Req() req: AccountRequest): Promise<SecretaryAssignmentsDto> {
    return this.access.assignments(secretaryAccount(req).id);
  }

  @Post('me/secretary-invitations/accept')
  @Roles('account', 'org_admin')
  @UseGuards(SecretaryOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAcceptedDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  accept(@Req() req: AccountRequest, @Body() { token }: SecretaryAcceptInputDto): Promise<SecretaryAcceptedDto> {
    return this.access.accept(secretaryAccount(req), token);
  }
}
