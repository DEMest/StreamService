import {
  Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto, EventVenueParamsDto } from '../event/event-feed.dto';
import {
  SecretaryAcceptInputDto, SecretaryAcceptedDto, SecretaryAccessDto, SecretaryAccountParamsDto, SecretaryAssignmentsDto,
  SecretaryInvitationInputDto, SecretaryInvitationParamsDto, SecretaryProfileInputDto, SecretaryTransferInputDto,
  SecretaryInvitationTargetsDto, SecretaryPasswordDto, SecretaryInvitationLinkDto, SecretaryInboxParamsDto,
  SecretaryPreviewDto, SecretaryInboxDto, SecretaryRequestsDto, SecretaryReplacementDto,
} from './secretary-access.dto';
import { SecretaryAccessService } from './secretary-access.service';
import { StudioEventAccess, StudioOriginGuard } from './studio-event-access';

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
@Roles('org_admin', 'account')
export class SecretaryAccessController {
  constructor(private readonly access: SecretaryAccessService, private readonly events: StudioEventAccess) {}

  private async organizer(req: AccountRequest, eventId: string) {
    const { orgId, executorAccountId } = await this.events.resolve(req, eventId);
    const accountId = executorAccountId ?? (req.user.accountId && verifiedAccount(req).id);
    return { orgId, executorAccountId, actorId: accountId ?? req.user.sub, byAccount: !!accountId };
  }

  @Get('org/events/:eventId/secretaries')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAccessDto })
  async list(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<SecretaryAccessDto> {
    return this.access.list(await this.organizer(req, eventId), eventId);
  }

  @Put('org/events/:eventId/secretary-profile')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  async profile(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: SecretaryProfileInputDto) {
    return this.access.setProfile(await this.organizer(req, eventId), eventId, input.profile);
  }

  @Post('org/events/:eventId/secretary-invitations')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Ответ одинаков для нового и существующего адреса.' })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  async invite(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: SecretaryInvitationInputDto) {
    await this.access.invite(await this.organizer(req, eventId), eventId, input);
  }

  @Post('org/events/:eventId/secretary-invitations/link')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  @ApiCreatedResponse({ type: SecretaryInvitationLinkDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  async link(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: SecretaryInvitationTargetsDto,
  ): Promise<SecretaryInvitationLinkDto> {
    return this.access.invite(await this.organizer(req, eventId), eventId, input, true);
  }

  @Get('org/secretary-requests')
  @Roles('org_admin')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryRequestsDto })
  async requests(@Req() req: AccountRequest): Promise<SecretaryRequestsDto> {
    if (req.user.accountId) verifiedAccount(req);
    return this.access.requests(req.user.orgId);
  }

  @Post('org/events/:eventId/secretary-invitations/:id/approve')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 429, type: ApiErrorDto })
  async approve(
    @Req() req: AccountRequest, @Param() { eventId, id }: SecretaryInvitationParamsDto,
    @Body() { password }: SecretaryPasswordDto,
  ) {
    await this.access.approve(await this.organizer(req, eventId), eventId, id, password);
  }

  @Delete('org/events/:eventId/secretary-invitations/:id')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  async cancel(@Req() req: AccountRequest, @Param() { eventId, id }: SecretaryInvitationParamsDto) {
    return this.access.cancel(await this.organizer(req, eventId), eventId, id);
  }

  @Put('org/events/:eventId/venues/:venueId/secretary')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 429, type: ApiErrorDto })
  async transfer(@Req() req: AccountRequest, @Param() params: EventVenueParamsDto, @Body() input: SecretaryTransferInputDto) {
    return this.access.transfer(await this.organizer(req, params.eventId), params.eventId, params.venueId, input);
  }

  @Delete('org/events/:eventId/secretaries/:accountId')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  async revoke(@Req() req: AccountRequest, @Param() { eventId, accountId }: SecretaryAccountParamsDto) {
    return this.access.revoke(await this.organizer(req, eventId), eventId, accountId);
  }

  @Get('me/secretary-events')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAssignmentsDto })
  assignments(@Req() req: AccountRequest): Promise<SecretaryAssignmentsDto> {
    return this.access.assignments(verifiedAccount(req).id);
  }

  @Post('me/secretary-events/:eventId/venues/:venueId/replacement')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  replacement(
    @Req() req: AccountRequest, @Param() { eventId, venueId }: EventVenueParamsDto,
    @Body() { assignmentVersion }: SecretaryReplacementDto,
  ) {
    return this.access.requestReplacement(verifiedAccount(req).id, eventId, venueId, assignmentVersion);
  }

  @Get('me/secretary-invitations')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryInboxDto })
  inbox(@Req() req: AccountRequest): Promise<SecretaryInboxDto> {
    return this.access.inbox(verifiedAccount(req));
  }

  @Post('me/secretary-invitations/preview')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryPreviewDto })
  preview(@Req() req: AccountRequest, @Body() { token }: SecretaryAcceptInputDto): Promise<SecretaryPreviewDto> {
    return this.access.preview(verifiedAccount(req), token);
  }

  @Post('me/secretary-invitations/apply')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 429, type: ApiErrorDto })
  apply(@Req() req: AccountRequest, @Body() { token }: SecretaryAcceptInputDto) {
    return this.access.apply(verifiedAccount(req), token);
  }

  @Post('me/secretary-invitations/:id/decline')
  @UseGuards(StudioOriginGuard)
  @HttpCode(204)
  @ApiNoContentResponse()
  decline(@Req() req: AccountRequest, @Param() { id }: SecretaryInboxParamsDto) {
    return this.access.decline(verifiedAccount(req), id);
  }

  @Post('me/secretary-invitations/:id/accept')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAcceptedDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  acceptById(@Req() req: AccountRequest, @Param() { id }: SecretaryInboxParamsDto) {
    return this.access.accept(verifiedAccount(req), { id });
  }

  @Post('me/secretary-invitations/accept')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @UseGuards(StudioOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryAcceptedDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  accept(@Req() req: AccountRequest, @Body() { token }: SecretaryAcceptInputDto): Promise<SecretaryAcceptedDto> {
    return this.access.accept(verifiedAccount(req), { token });
  }
}
