import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { LiveStreamPageDto } from './live-stream.dto';
import { PublicService } from './public.service';

@ApiTags('public-streams')
@Controller('v1/public/streams')
export class PublicStreamsController {
  constructor(private readonly pub: PublicService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Публичные трансляции, которые сейчас в эфире' })
  @ApiOkResponse({ type: LiveStreamPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  getLiveStreams(@Query() query: CursorQueryDto): Promise<LiveStreamPageDto> {
    return this.pub.getLiveStreams(query);
  }
}
