import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags,
} from '@nestjs/swagger';
import { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { EventParamsDto } from '../event/event-feed.dto';
import {
  StudioBoutDto, StudioBoutParamsDto, StudioEventDto, StudioEventsDto, StudioScoreActionDto, StudioScoreboardDto,
} from './studio-scoreboard.dto';
import { StudioScoreboardService } from './studio-scoreboard.service';

function orgId(user: JwtPayload): string {
  if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
  return user.orgId;
}

@ApiTags('studio-scoreboard')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@Controller('v1/org/scoreboard/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class StudioScoreboardController {
  constructor(private readonly studio: StudioScoreboardService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Турниры организации в Студии' })
  @ApiOkResponse({ type: StudioEventsDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  list(@CurrentUser() user: JwtPayload, @Query() query: CursorQueryDto): Promise<StudioEventsDto> {
    return this.studio.listEvents(orgId(user), query);
  }

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Ковры и схватки турнира для ведения счёта' })
  @ApiOkResponse({ type: StudioScoreboardDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  get(@CurrentUser() user: JwtPayload, @Param() params: EventParamsDto): Promise<StudioScoreboardDto> {
    return this.studio.getEvent(orgId(user), params.eventId);
  }

  @Post(':eventId/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Начать опубликованный турнир' })
  @ApiOkResponse({ type: StudioEventDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  start(@CurrentUser() user: JwtPayload, @Param() params: EventParamsDto): Promise<StudioEventDto> {
    return this.studio.changeEventStatus(orgId(user), params.eventId, 'start');
  }

  @Post(':eventId/finish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Завершить турнир' })
  @ApiOkResponse({ type: StudioEventDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  finish(@CurrentUser() user: JwtPayload, @Param() params: EventParamsDto): Promise<StudioEventDto> {
    return this.studio.changeEventStatus(orgId(user), params.eventId, 'finish');
  }

  @Post(':eventId/bouts/:boutId/actions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Начать или завершить схватку, изменить счёт либо отменить последнее действие' })
  @ApiOkResponse({ type: StudioBoutDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  apply(
    @CurrentUser() user: JwtPayload,
    @Param() params: StudioBoutParamsDto,
    @Body() action: StudioScoreActionDto,
  ): Promise<StudioBoutDto> {
    return this.studio.applyAction(orgId(user), params.eventId, params.boutId, action);
  }
}
