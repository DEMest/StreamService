import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse,
  ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiServiceUnavailableResponse, ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioOriginGuard } from '../org/studio-event-access';
import { ExecutorChatService } from './executor-chat.service';
import {
  CreateStudioChatSessionDto, DeleteStudioChatSessionQueryDto, ExecutorChatParamsDto, ExecutorChatsParamsDto,
  ExecutorChatStatusDto, StudioChatDto, StudioChatInputDto, StudioChatSessionDto,
} from './studio-chat.dto';

function key(req: AccountRequest, { eventId, executorId }: ExecutorChatsParamsDto) {
  return { eventId, executorId, accountId: verifiedAccount(req).id };
}

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiConflictResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@Controller('v1/org/events/assistant/chat/sessions/tournament/:eventId')
@UseGuards(JwtAuthGuard, RolesGuard, StudioOriginGuard)
@Roles('account')
export class ExecutorChatController {
  constructor(private readonly chat: ExecutorChatService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: ExecutorChatStatusDto })
  status(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.chat.status(verifiedAccount(req).id, eventId);
  }

  @Get(':executorId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: [StudioChatSessionDto] })
  list(@Req() req: AccountRequest, @Param() params: ExecutorChatsParamsDto) {
    return this.chat.list(key(req, params));
  }

  @Post(':executorId')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: StudioChatDto })
  create(@Req() req: AccountRequest, @Param() params: ExecutorChatsParamsDto, @Body() input: CreateStudioChatSessionDto) {
    return this.chat.create(key(req, params), input);
  }

  @Get(':executorId/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  read(@Req() req: AccountRequest, @Param() params: ExecutorChatParamsDto) {
    return this.chat.read(key(req, params), params.id);
  }

  @Post(':executorId/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  send(@Req() req: AccountRequest, @Param() params: ExecutorChatParamsDto, @Body() input: StudioChatInputDto) {
    return this.chat.send(key(req, params), params.id, input, req.user);
  }

  @Delete(':executorId/:id')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse()
  remove(@Req() req: AccountRequest, @Param() params: ExecutorChatParamsDto, @Query() query: DeleteStudioChatSessionQueryDto) {
    return this.chat.remove(key(req, params), params.id, query);
  }
}
