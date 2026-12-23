import {
  Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiConflictResponse, ApiCreatedResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiResponse, ApiTags,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioOriginGuard } from './studio-event-access';
import {
  StudioAccessDto, StudioExecutorAcceptDto, StudioExecutorAcceptedDto, StudioExecutorInputDto, StudioExecutorInboxDto,
  StudioExecutorInvitationParamsDto, StudioExecutorPreviewDto,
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
  @ApiResponse({ status: 429, type: ApiErrorDto })
  @ApiResponse({ status: 503, type: ApiErrorDto })
  invite(@Req() req: AccountRequest, @Body() input: StudioExecutorInputDto): Promise<StudioExecutorLinkDto> {
    return this.executor.invite(req.user.orgId, input, req.user.accountId ?? req.user.sub);
  }

  @Patch('org/executors/:executorId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorUpdatedDto })
  @ApiResponse({ status: 429, type: ApiErrorDto })
  @ApiResponse({ status: 503, type: ApiErrorDto })
  update(
    @Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Body() input: StudioExecutorPatchDto,
  ) {
    return this.executor.update(req.user.orgId, executorId, input, req.user.accountId ?? req.user.sub);
  }

  @Delete('org/executors/:executorId')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(
    @Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Query() { version }: StudioExecutorVersionDto,
  ) {
    return this.executor.remove(req.user.orgId, executorId, version, req.user.accountId ?? req.user.sub);
  }

  @Delete('org/events/:eventId/executor')
  @HttpCode(204)
  @ApiNoContentResponse()
  revoke(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.executor.revoke(req.user.orgId, eventId, req.user.accountId ?? req.user.sub);
  }

  @Post('org/executors/:executorId/approve')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @HttpCode(204)
  @ApiNoContentResponse()
  approve(@Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Body() { version }: StudioExecutorVersionDto) {
    return this.executor.approve(req.user.orgId, executorId, version, req.user.accountId ?? req.user.sub);
  }

  @Post('org/executors/:executorId/reject')
  @HttpCode(204)
  @ApiNoContentResponse()
  reject(@Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Body() { version }: StudioExecutorVersionDto) {
    return this.executor.remove(req.user.orgId, executorId, version, req.user.accountId ?? req.user.sub, 'reject');
  }

  @Get('me/executor-invitations')
  @Roles('account')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorInboxDto })
  inbox(@Req() req: AccountRequest): Promise<StudioExecutorInboxDto> {
    return this.executor.inbox(verifiedAccount(req));
  }

  @Post('me/executor-invitations/preview')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @Roles('account')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorPreviewDto })
  preview(@Req() req: AccountRequest, @Body() body: StudioExecutorAcceptDto): Promise<StudioExecutorPreviewDto> {
    return this.executor.preview(verifiedAccount(req), body);
  }

  @Post('me/executor-invitations/accept')
  @ApiResponse({ status: 503, type: ApiErrorDto })
  @Roles('account')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: StudioExecutorAcceptedDto })
  accept(@Req() req: AccountRequest, @Body() body: StudioExecutorAcceptDto) {
    return this.executor.accept(verifiedAccount(req), body);
  }

  @Post('me/executor-invitations/:invitationId/decline')
  @Roles('account')
  @HttpCode(204)
  @ApiNoContentResponse()
  decline(@Req() req: AccountRequest, @Param() { invitationId }: StudioExecutorInvitationParamsDto) {
    return this.executor.dismiss(verifiedAccount(req), invitationId, 'decline');
  }

  @Post('me/executor-invitations/:invitationId/withdraw')
  @Roles('account')
  @HttpCode(204)
  @ApiNoContentResponse()
  withdraw(@Req() req: AccountRequest, @Param() { invitationId }: StudioExecutorInvitationParamsDto) {
    return this.executor.dismiss(verifiedAccount(req), invitationId, 'withdraw');
  }

  @Delete('me/executors/:executorId')
  @Roles('account')
  @HttpCode(204)
  @ApiNoContentResponse()
  leave(@Req() req: AccountRequest, @Param() { executorId }: StudioExecutorParamsDto,
    @Query() { version }: StudioExecutorVersionDto) {
    return this.executor.leave(verifiedAccount(req).id, executorId, version);
  }
}
