import { BadRequestException, Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TimingDto, VenueOverlayDto } from '../bridge/bridge.dto';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { EventParamsDto } from './event-feed.dto';
import { PublicScoreboardBoutDto, ScoreboardPageDto } from './scoreboard.dto';
import { ScoreboardService } from './scoreboard.service';

class CurrentScoreboardDto {
  @ApiProperty({ type: [PublicScoreboardBoutDto] }) items: PublicScoreboardBoutDto[];
  @ApiProperty({ type: [TimingDto] }) timing: TimingDto[];
  @ApiProperty({ type: [String] }) timingVenueIds: string[];
  @ApiProperty({ type: [VenueOverlayDto] }) overlays: VenueOverlayDto[];
  @ApiProperty() serverTime: number;
}

@ApiTags('scoreboard')
@Controller('v1/public/events/:eventId/scoreboard')
export class ScoreboardController {
  constructor(private readonly scoreboard: ScoreboardService) {}

  @Get('current')
  @Header('Cache-Control', 'no-store')
  @ApiQuery({ name: 'since', required: false, type: Number, description: 'serverTime предыдущего ответа, мс' })
  @ApiOkResponse({ type: CurrentScoreboardDto })
  current(@Param() params: EventParamsDto, @Query('since') since?: string) {
    if (since !== undefined && (typeof since !== 'string' || !/^\d{1,15}$/.test(since))) {
      throw new BadRequestException('Некорректная метка времени');
    }
    return this.scoreboard.current(params.eventId, since ? Number(since) : undefined);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Снимок табло публичного турнира' })
  @ApiOkResponse({ type: ScoreboardPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  snapshot(@Param() params: EventParamsDto, @Query() query: CursorQueryDto): Promise<ScoreboardPageDto> {
    return this.scoreboard.snapshot(params.eventId, query);
  }
}
