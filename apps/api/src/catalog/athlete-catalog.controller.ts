import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { AthleteCatalogPageDto, AthleteCatalogParamsDto, AthleteCatalogQueryDto, GlobalAthleteProfileDto } from './athlete-catalog.dto';
import { AthleteCatalogService } from './athlete-catalog.service';

@ApiTags('athletes')
@ApiBadRequestResponse({ type: ApiErrorDto })
@Controller('v1/public/athletes')
export class AthleteCatalogController {
  constructor(private readonly athletes: AthleteCatalogService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Спортсмены публичных турниров, международный рейтинг и поиск' })
  @ApiOkResponse({ type: AthleteCatalogPageDto })
  list(@Query() query: AthleteCatalogQueryDto): Promise<AthleteCatalogPageDto> {
    return this.athletes.list(query);
  }

  @Get(':athleteId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Профиль и история спортсмена. Курсор продолжает локальные схватки.' })
  @ApiOkResponse({ type: GlobalAthleteProfileDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiResponse({ status: 503, type: ApiErrorDto })
  profile(@Param() params: AthleteCatalogParamsDto, @Query() query: CursorQueryDto): Promise<GlobalAthleteProfileDto> {
    return this.athletes.profile(params.athleteId, query);
  }
}
