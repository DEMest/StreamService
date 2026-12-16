import { Controller, Get, Header, Query, Req } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import type { AccountRequest } from '../auth/account-identity';
import { OptionalEventSession } from '../event/optional-event-session.guard';
import { LiveStreamPageDto } from './live-stream.dto';
import { PublicService } from './public.service';

@ApiTags('public-streams')
@Controller('v1/public/streams')
export class PublicStreamsController {
  constructor(private readonly pub: PublicService) {}

  @Get('live')
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Публичные трансляции, которые сейчас в эфире',
    description: 'Сначала идут трансляции текущих турниров из подписок. После смены аккаунта или подписок запросите первую страницу.',
  })
  @ApiOkResponse({ type: LiveStreamPageDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  getLiveStreams(@Query() query: CursorQueryDto, @Req() req: AccountRequest): Promise<LiveStreamPageDto> {
    return this.pub.getLiveStreams(query, req.accountSession?.accountId);
  }
}
