import { Body, Controller, Get, Header, Module, Param, Put, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { PublicBoutHighlightsDto, StudioBoutHighlightSelectionDto, StudioBoutHighlightsDto } from './bout-highlights.dto';
import { BoutHighlightsService } from './bout-highlights.service';
import { EventBoutParamsDto } from './event-feed.dto';

function organization(user: JwtPayload): string {
  if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
  return user.orgId;
}

@ApiTags('event-feed')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@Controller('v1/public/events/:eventId/bouts/:boutId/highlights')
export class PublicBoutHighlightsController {
  constructor(private readonly service: BoutHighlightsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PublicBoutHighlightsDto })
  get(@Param() { eventId, boutId }: EventBoutParamsDto): Promise<PublicBoutHighlightsDto> {
    return this.service.publicHighlights(eventId, boutId);
  }
}

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
@Controller('v1/org/events/:eventId/bouts/:boutId/highlights')
export class StudioBoutHighlightsController {
  constructor(private readonly service: BoutHighlightsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioBoutHighlightsDto })
  get(@CurrentUser() user: JwtPayload, @Param() { eventId, boutId }: EventBoutParamsDto): Promise<StudioBoutHighlightsDto> {
    return this.service.studioHighlights(organization(user), eventId, boutId);
  }

  @Put()
  @ApiOkResponse({ type: StudioBoutHighlightsDto })
  update(
    @CurrentUser() user: JwtPayload, @Param() { eventId, boutId }: EventBoutParamsDto,
    @Body() { actionIds }: StudioBoutHighlightSelectionDto,
  ): Promise<StudioBoutHighlightsDto> {
    return this.service.updateSelection(organization(user), eventId, boutId, actionIds);
  }
}

@Module({
  controllers: [PublicBoutHighlightsController, StudioBoutHighlightsController],
  providers: [BoutHighlightsService],
})
export class BoutHighlightsModule {}
