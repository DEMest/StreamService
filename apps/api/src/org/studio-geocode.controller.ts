import { Controller, Get, Header, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { StudioGeocodeQueryDto, StudioGeocodeResultDto } from './studio-geocode.dto';
import { StudioGeocodeService } from './studio-geocode.service';

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@Controller('v1/org/geo/geocode')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class StudioGeocodeController {
  constructor(private readonly geocoder: StudioGeocodeService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Подбор координат по адресу турнира' })
  @ApiOkResponse({ type: [StudioGeocodeResultDto] })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'GEOCODER_UNAVAILABLE: введите координаты вручную.' })
  search(@CurrentUser() user: JwtPayload, @Query() { q }: StudioGeocodeQueryDto): Promise<StudioGeocodeResultDto[]> {
    if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
    return this.geocoder.search(user.orgId, q);
  }
}
