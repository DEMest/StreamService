import { Controller, Get, Header, Optional, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { AthleteCatalogService } from '../catalog/athlete-catalog.service';
import { CatalogService } from '../catalog/catalog.service';
import { MIN_SEARCH_QUERY_LENGTH, SearchQueryDto, SearchResultsDto } from './search.dto';
import { SearchService } from './search.service';

/**
 * Публичный поиск по сайту. Без авторизации: отдаёт только то, что и так
 * открыто анониму.
 *
 * Кэш короткий: список эфиров меняется в момент выхода в эфир, а поиск —
 * первое, куда пойдёт зритель, не нашедший трансляцию.
 *
 * Первый эндпоинт, описанный по правилам контракта (docs/api-contract.md):
 * классы запроса и ответа, валидация, место в OpenAPI.
 */
@ApiTags('search')
@Controller('v1/public/search')
export class SearchController {
  constructor(
    private search: SearchService,
    @Optional() private readonly catalog?: CatalogService,
    @Optional() private readonly athletes?: AthleteCatalogService,
  ) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  @ApiOperation({
    summary: 'Поиск по организациям, стримам и записям эфиров',
    description: 'В режиме catalog=world дополнительно возвращает до шести турниров и шести спортсменов. '
      + 'При недоступности внешних данных остаются местные результаты.',
  })
  @ApiOkResponse({ type: SearchResultsDto })
  @ApiBadRequestResponse({ type: ApiErrorDto, description: '`VALIDATION_FAILED` — `q` передан не строкой.' })
  async find(@Query() query: SearchQueryDto): Promise<SearchResultsDto> {
    const results = await this.search.search(query.q ?? '');
    if (query.catalog !== 'world' || results.query.length < MIN_SEARCH_QUERY_LENGTH) return results;
    const params = { q: results.query, limit: 6 };
    const [events, athletes] = await Promise.all([this.catalog.list(params), this.athletes.list(params)]);
    return {
      ...results, events: events.items, athletes: athletes.items,
      catalogUnavailable: Boolean(events.coverage?.unavailable.length || athletes.coverage.unavailable.length),
    };
  }
}
