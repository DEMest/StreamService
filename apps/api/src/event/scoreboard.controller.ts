import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { ScoreboardPageDto, ScoreboardParamsDto } from './scoreboard.dto';
import { ScoreboardService } from './scoreboard.service';

@ApiTags('scoreboard')
@Controller('v1/public/events/:eventId/scoreboard')
export class ScoreboardController {
  constructor(private readonly scoreboard: ScoreboardService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Снимок табло опубликованного турнира' })
  @ApiOkResponse({ type: ScoreboardPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  snapshot(@Param() params: ScoreboardParamsDto, @Query() query: CursorQueryDto): Promise<ScoreboardPageDto> {
    return this.scoreboard.snapshot(params.eventId, query);
  }
}
