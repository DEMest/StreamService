import { Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { StudioOriginGuard } from './studio-event-access';
import { TestCheckoutDto, TestPaymentInputDto, TestPaymentsDto } from './studio-test-payments.dto';
import { StudioTestPaymentsService } from './studio-test-payments.service';

@ApiTags('studio')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiUnauthorizedResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiServiceUnavailableResponse({ type: ApiErrorDto })
@Controller('v1/org/test-payments')
@UseGuards(JwtAuthGuard, RolesGuard, StudioOriginGuard)
@Roles('org_admin')
export class StudioTestPaymentsController {
  constructor(private readonly shop: StudioTestPaymentsService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: TestCheckoutDto, description: 'Создать или продолжить тестовый платёж ЮKassa.' })
  @ApiConflictResponse({ type: ApiErrorDto })
  checkout(@CurrentUser() user: JwtPayload, @Body() input: TestPaymentInputDto): Promise<TestCheckoutDto> {
    return this.shop.checkout(user.orgId, input);
  }

  @Post('check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: TestPaymentsDto, description: 'Проверить незавершённые платежи тестовой организации.' })
  check(@CurrentUser() user: JwtPayload): Promise<TestPaymentsDto> {
    return this.shop.check(user.orgId);
  }
}
