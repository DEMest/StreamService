import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse,
  ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountGuard, CurrentAccountId, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { BoutCommentDto, BoutCommentPageDto, BoutCommentParamsDto, CreateBoutCommentDto } from './bout-comments.dto';
import { BoutCommentsService } from './bout-comments.service';
import { OptionalEventSession } from './optional-event-session.guard';
import { EventBoutParamsDto } from './tournament-engagement.dto';

@ApiTags('tournament-engagement')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@Controller('v1/public/events/:eventId/bouts/:boutId/comments')
export class BoutCommentsController {
  constructor(private readonly comments: BoutCommentsService) {}

  @Get()
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiOperation({ summary: 'Комментарии к открытой записи схватки, сначала новые' })
  @ApiOkResponse({ type: BoutCommentPageDto })
  list(@Param() params: EventBoutParamsDto, @Query() query: CursorQueryDto, @Req() req: AccountRequest) {
    return this.comments.list(params, query, req.accountSession?.accountId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, AccountGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOperation({ summary: 'Оставить комментарий к записи схватки' })
  @ApiCreatedResponse({ type: BoutCommentDto })
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  @ApiTooManyRequestsResponse({ type: ApiErrorDto })
  create(@Param() params: EventBoutParamsDto, @Body() body: CreateBoutCommentDto, @CurrentAccountId() accountId: string) {
    return this.comments.create(params, body.text, accountId);
  }

  @Delete(':commentId')
  @UseGuards(JwtAuthGuard, AccountGuard)
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiOperation({ summary: 'Удалить свой комментарий к записи' })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: ApiErrorDto })
  remove(@Param() params: BoutCommentParamsDto, @CurrentAccountId() accountId: string) {
    return this.comments.remove(params, accountId);
  }
}
