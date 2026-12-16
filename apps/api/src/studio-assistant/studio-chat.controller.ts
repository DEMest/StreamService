import {
  Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse,
  ApiCreatedResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiServiceUnavailableResponse,
  ApiTags, ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import {
  CreateStudioChatSessionDto, DeleteStudioChatSessionQueryDto, StudioChatDto, StudioChatInputDto,
  StudioChatSessionDto, StudioChatSessionParamsDto,
} from './studio-chat.dto';
import { StudioChatService } from './studio-chat.service';

function organization(user: JwtPayload): string {
  if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
  return user.orgId;
}

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiConflictResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@Controller('v1/org/events/assistant/chat')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class StudioChatController {
  constructor(private readonly studio: StudioChatService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  read(@CurrentUser() user: JwtPayload): Promise<StudioChatDto> {
    return this.studio.chat(organization(user));
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  send(@CurrentUser() user: JwtPayload, @Body() input: StudioChatInputDto): Promise<StudioChatDto> {
    return this.studio.sendChat(organization(user), input, user);
  }

  @Get('sessions')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: [StudioChatSessionDto] })
  listSessions(@CurrentUser() user: JwtPayload): Promise<StudioChatSessionDto[]> {
    return this.studio.listSessions(organization(user));
  }

  @Post('sessions')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: StudioChatDto })
  createSession(@CurrentUser() user: JwtPayload, @Body() input: CreateStudioChatSessionDto): Promise<StudioChatDto> {
    return this.studio.createSession(organization(user), input);
  }

  @Get('sessions/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  readSession(@CurrentUser() user: JwtPayload, @Param() { id }: StudioChatSessionParamsDto): Promise<StudioChatDto> {
    return this.studio.chat(organization(user), id);
  }

  @Post('sessions/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  sendMessage(
    @CurrentUser() user: JwtPayload, @Param() { id }: StudioChatSessionParamsDto, @Body() input: StudioChatInputDto,
  ): Promise<StudioChatDto> {
    return this.studio.sendChat(organization(user), input, user, id);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse()
  deleteSession(
    @CurrentUser() user: JwtPayload, @Param() { id }: StudioChatSessionParamsDto,
    @Query() query: DeleteStudioChatSessionQueryDto,
  ): Promise<void> {
    return this.studio.deleteSession(organization(user), id, query);
  }
}
