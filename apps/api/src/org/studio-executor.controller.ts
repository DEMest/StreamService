import {
  Body, Controller, Delete, Header, HttpCode, Param, Post, Req, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiTags,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioOriginGuard } from './studio-event-access';
import { StudioExecutorAcceptDto, StudioExecutorInputDto, StudioExecutorLinkDto, StudioSavedDto } from './studio-event.dto';
import { StudioExecutorService } from './studio-executor.service';

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@Controller('v1')
@UseGuards(JwtAuthGuard, RolesGuard, StudioOriginGuard)
@Roles('org_admin')
export class StudioExecutorController {
  constructor(private readonly executor: StudioExecutorService) {}

  @Post('org/events/executor-invitations')
  @Header('Cache-Control', 'private, no-store')
  @ApiCreatedResponse({ type: StudioExecutorLinkDto })
  invite(@Req() req: AccountRequest, @Body() input: StudioExecutorInputDto): Promise<StudioExecutorLinkDto> {
    return this.executor.invite(req.user.orgId, input);
  }

  @Delete('org/events/:eventId/executor')
  @HttpCode(204)
  @ApiNoContentResponse()
  revoke(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.executor.revoke(req.user.orgId, eventId);
  }

  @Post('me/executor-invitations/accept')
  @Roles('account', 'org_admin')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioSavedDto })
  accept(@Req() req: AccountRequest, @Body() { token }: StudioExecutorAcceptDto) {
    return this.executor.accept(verifiedAccount(req).id, token);
  }
}
