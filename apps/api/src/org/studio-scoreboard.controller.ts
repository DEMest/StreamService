import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags,
} from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioEventAccess } from './studio-event-access';
import {
  StudioBoutDto, StudioBoutParamsDto, StudioEventDto, StudioEventsDto, StudioScoreActionDto, StudioScoreboardDto,
} from './studio-scoreboard.dto';
import { StudioScoreboardService } from './studio-scoreboard.service';

@ApiTags('studio-scoreboard')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@Controller('v1/org/scoreboard/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin', 'account')
export class StudioScoreboardController {
  constructor(private readonly studio: StudioScoreboardService, private readonly events: StudioEventAccess) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Турниры организации в Студии' })
  @ApiOkResponse({ type: StudioEventsDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  list(@Req() req: AccountRequest, @Query() query: CursorQueryDto): Promise<StudioEventsDto> {
    return this.studio.listEvents(this.events.scope(req), query);
  }

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Ковры и схватки турнира для ведения счёта' })
  @ApiOkResponse({ type: StudioScoreboardDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async get(@Req() req: AccountRequest, @Param() params: EventParamsDto): Promise<StudioScoreboardDto> {
    return this.studio.getEvent(await this.events.resolve(req, params.eventId), params.eventId);
  }

  @Post(':eventId/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Начать опубликованный турнир' })
  @ApiOkResponse({ type: StudioEventDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  async start(@Req() req: AccountRequest, @Param() params: EventParamsDto): Promise<StudioEventDto> {
    return this.studio.changeEventStatus(await this.events.resolve(req, params.eventId), params.eventId, 'start');
  }

  @Post(':eventId/finish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Завершить турнир' })
  @ApiOkResponse({ type: StudioEventDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  async finish(@Req() req: AccountRequest, @Param() params: EventParamsDto): Promise<StudioEventDto> {
    return this.studio.changeEventStatus(await this.events.resolve(req, params.eventId), params.eventId, 'finish');
  }

  @Post(':eventId/bouts/:boutId/actions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Начать или завершить схватку, изменить счёт либо отменить последнее действие' })
  @ApiOkResponse({ type: StudioBoutDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  async apply(
    @Req() req: AccountRequest,
    @Param() params: StudioBoutParamsDto,
    @Body() action: StudioScoreActionDto,
  ): Promise<StudioBoutDto> {
    return this.studio.applyAction(await this.events.resolve(req, params.eventId), params.eventId, params.boutId, action);
  }
}
