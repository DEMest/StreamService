import {
  Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiConflictResponse, ApiCreatedResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiTags,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioOriginGuard } from './studio-event-access';
import {
  StudioAccessDto, StudioExecutorAcceptDto, StudioExecutorAcceptedDto, StudioExecutorInputDto,
  StudioExecutorLinkDto, StudioExecutorParamsDto, StudioExecutorPatchDto, StudioExecutorUpdatedDto, StudioExecutorVersionDto,
} from './studio-event.dto';
import { StudioExecutorService } from './studio-executor.service';

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiConflictResponse({ type: ApiErrorDto })
@Controller('v1')
@UseGuards(JwtAuthGuard, RolesGuard, StudioOriginGuard)
@Roles('org_admin')
export class StudioExecutorController {
  constructor(private readonly executor: StudioExecutorService) {}

  @Get('org/executors')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioAccessDto })
  list(@Req() req: AccountRequest): Promise<StudioAccessDto> {
    return this.executor.list(req.user.orgId);
  }

  @Post('org/events/executor-invitations')
  @Header('Cache-Control', 'private, no-store')
  @ApiCreatedResponse({ type: StudioExecutorLinkDto })
  invite(@Req() req: AccountRequest, @Body() input: StudioExecutorInputDto): Promise<StudioExecutorLinkDto> {
    return this.executor.invite(req.user.orgId, input);
  }

  @Patch('org/executors/:executorId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorUpdatedDto })
  update(
    @Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Body() input: StudioExecutorPatchDto,
  ) {
    return this.executor.update(req.user.orgId, executorId, input);
  }

  @Delete('org/executors/:executorId')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(
    @Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Query() { version }: StudioExecutorVersionDto,
  ) {
    return this.executor.remove(req.user.orgId, executorId, version);
  }

  @Delete('org/events/:eventId/executor')
  @HttpCode(204)
  @ApiNoContentResponse()
  revoke(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.executor.revoke(req.user.orgId, eventId);
  }

  @Post('me/executor-invitations/accept')
  @Roles('account')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorAcceptedDto })
  accept(@Req() req: AccountRequest, @Body() { token }: StudioExecutorAcceptDto) {
    return this.executor.accept(verifiedAccount(req).id, token);
  }
}
