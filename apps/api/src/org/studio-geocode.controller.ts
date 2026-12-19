import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { StudioEventAccess } from './studio-event-access';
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
@Roles('org_admin', 'account')
export class StudioGeocodeController {
  constructor(private readonly geocoder: StudioGeocodeService, private readonly access: StudioEventAccess) {}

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
  async search(@Req() req: AccountRequest, @Query() { q, eventId }: StudioGeocodeQueryDto): Promise<StudioGeocodeResultDto[]> {
    const { orgId } = await this.access.resolve(req, eventId);
    return this.geocoder.search(orgId, q);
  }
}
