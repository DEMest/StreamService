import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { EventMapDto, EventMapQueryDto } from './event-map.dto';
import { EventMapService } from './event-map.service';

@ApiTags('event-map')
@Controller('v1/public/map/events')
export class EventMapController {
  constructor(private readonly map: EventMapService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Турниры в видимой области карты',
    description: 'По умолчанию предстоящие, идущие и завершившиеся за последние 30 дней. ' +
      'В catalog=world — весь доступный период, группировка без обрезания выборки и признаки эфиров. ' +
      'В coverage указаны загруженные годы. birthYearFrom и birthYearTo применяются к участникам расписания.',
  })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiOkResponse({ type: EventMapDto })
  list(@Query() query: EventMapQueryDto): Promise<EventMapDto> {
    return this.map.list(query);
  }
}
