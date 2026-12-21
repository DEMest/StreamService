import { Body, Controller, Get, Header, Module, Param, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { StudioEventAccess } from '../org/studio-event-access';
import { PublicBoutHighlightsDto, StudioBoutHighlightSelectionDto, StudioBoutHighlightsDto } from './bout-highlights.dto';
import { BoutHighlightsService } from './bout-highlights.service';
import { EventBoutParamsDto } from './event-feed.dto';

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
@Roles('org_admin', 'account')
@Controller('v1/org/events/:eventId/bouts/:boutId/highlights')
export class StudioBoutHighlightsController {
  constructor(private readonly service: BoutHighlightsService, private readonly access: StudioEventAccess) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioBoutHighlightsDto })
  async get(@Req() req: AccountRequest, @Param() { eventId, boutId }: EventBoutParamsDto): Promise<StudioBoutHighlightsDto> {
    return this.service.studioHighlights(await this.access.resolve(req, eventId), eventId, boutId);
  }

  @Put()
  @ApiOkResponse({ type: StudioBoutHighlightsDto })
  async update(
    @Req() req: AccountRequest, @Param() { eventId, boutId }: EventBoutParamsDto,
    @Body() { actionIds }: StudioBoutHighlightSelectionDto,
  ): Promise<StudioBoutHighlightsDto> {
    return this.service.updateSelection(await this.access.resolve(req, eventId), eventId, boutId, actionIds);
  }
}

@Module({
  controllers: [PublicBoutHighlightsController, StudioBoutHighlightsController],
  providers: [StudioEventAccess, BoutHighlightsService],
})
export class BoutHighlightsModule {}
