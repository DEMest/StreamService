import { Body, Controller, Get, Header, HttpCode, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiServiceUnavailableResponse, ApiTags, ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { StudioChatDto, StudioChatInputDto } from './studio-chat.dto';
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
@Controller('v1/org/events/assistant/chat')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class StudioChatController {
  constructor(private readonly studio: StudioChatService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  read(@CurrentUser() user: JwtPayload): Promise<StudioChatDto> {
    return this.studio.chat(organization(user));
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioChatDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  send(@CurrentUser() user: JwtPayload, @Body() input: StudioChatInputDto): Promise<StudioChatDto> {
    return this.studio.sendChat(organization(user), input, user);
  }
}
