import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto, EventVenueParamsDto } from '../event/event-feed.dto';
import type { SecretaryActor } from './secretary-access-policy';
import { StudioOriginGuard } from './studio-event-access';
import {
  SecretaryActionDto, SecretaryBoardDto, SecretaryBoutDto, SecretaryBoutParamsDto,
  SecretaryHistoryDto, SecretaryHistoryQueryDto, SecretaryParticipantsDto, SecretaryQuickStartDto,
} from './secretary.dto';
import { SecretaryService } from './secretary.service';
import { StudioScoreboardService } from './studio-scoreboard.service';

function actor(req: AccountRequest): SecretaryActor {
  const { user } = req;
  const accountId = user.accountId || user.role === 'account' ? verifiedAccount(req).id : undefined;
  return { orgId: user.role === 'org_admin' ? user.orgId : undefined, accountId, actorId: accountId ?? user.sub };
}

const bouts = ':eventId/venues/:venueId/bouts';
const actions = bouts + '/:boutId/actions';

@ApiTags('secretary')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiUnauthorizedResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@Controller('v1/secretary/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin', 'account')
export class SecretaryController {
  constructor(private readonly desk: SecretaryService, private readonly studio: StudioScoreboardService) {}

  @Get(':eventId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryBoardDto })
  board(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<SecretaryBoardDto> {
    return this.desk.board(actor(req), eventId);
  }

  @Post(bouts)
  @UseGuards(StudioOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryBoutDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  quickStart(
    @Req() req: AccountRequest, @Param() params: EventVenueParamsDto, @Body() input: SecretaryQuickStartDto,
  ): Promise<SecretaryBoutDto> {
    return this.studio.quickStart(actor(req), params, input);
  }

  @Put(bouts + '/:boutId/participants')
  @UseGuards(StudioOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryBoutDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  participants(
    @Req() req: AccountRequest, @Param() params: SecretaryBoutParamsDto, @Body() input: SecretaryParticipantsDto,
  ): Promise<SecretaryBoutDto> {
    return this.studio.setParticipants(actor(req), params, input);
  }

  @Get(actions)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryHistoryDto })
  history(
    @Req() req: AccountRequest, @Param() params: SecretaryBoutParamsDto, @Query() query: SecretaryHistoryQueryDto,
  ): Promise<SecretaryHistoryDto> {
    return this.desk.history(actor(req), params, query);
  }

  @Post(actions)
  @UseGuards(StudioOriginGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: SecretaryBoutDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  apply(
    @Req() req: AccountRequest, @Param() params: SecretaryBoutParamsDto, @Body() action: SecretaryActionDto,
  ): Promise<SecretaryBoutDto> {
    return this.studio.applySecretaryAction(actor(req), params, action);
  }
}
