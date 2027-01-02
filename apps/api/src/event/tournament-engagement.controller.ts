import { Body, Controller, Delete, Get, Header, Param, Put, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountGuard, CurrentAccountId } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { EventFeedPageDto, EventParamsDto } from './event-feed.dto';
import { EventFeedService } from './event-feed.service';
import { EventFavoritesDto, FavoriteChangesDto, BoutLikeDto, EventBoutParamsDto, TournamentSubscriptionDto } from './tournament-engagement.dto';
import { TournamentEngagementService } from './tournament-engagement.service';

@ApiTags('tournament-engagement')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiUnauthorizedResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@UseGuards(JwtAuthGuard, AccountGuard)
@Controller('v1')
export class TournamentEngagementController {
  constructor(private readonly engagement: TournamentEngagementService, private readonly feed: EventFeedService) {}

  @Put('public/events/:eventId/bouts/:boutId/like')
  @ApiOperation({ summary: 'Поставить лайк схватке. Повторный запрос сохраняет тот же лайк.' })
  @ApiOkResponse({ type: BoutLikeDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  like(@CurrentAccountId() accountId: string, @Param() { eventId, boutId }: EventBoutParamsDto): Promise<BoutLikeDto> {
    return this.engagement.setLike(accountId, eventId, boutId, true);
  }

  @Delete('public/events/:eventId/bouts/:boutId/like')
  @ApiOperation({ summary: 'Снять лайк со схватки' })
  @ApiOkResponse({ type: BoutLikeDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  unlike(@CurrentAccountId() accountId: string, @Param() { eventId, boutId }: EventBoutParamsDto): Promise<BoutLikeDto> {
    return this.engagement.setLike(accountId, eventId, boutId, false);
  }

  @Put('public/events/:eventId/subscription')
  @ApiOperation({ summary: 'Подписаться на турнир. Повторный запрос сохраняет ту же подписку.' })
  @ApiOkResponse({ type: TournamentSubscriptionDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  subscribe(@CurrentAccountId() accountId: string, @Param() { eventId }: EventParamsDto): Promise<TournamentSubscriptionDto> {
    return this.engagement.setSubscription(accountId, eventId, true);
  }

  @Delete('public/events/:eventId/subscription')
  @ApiOperation({ summary: 'Отписаться от турнира' })
  @ApiOkResponse({ type: TournamentSubscriptionDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  unsubscribe(@CurrentAccountId() accountId: string, @Param() { eventId }: EventParamsDto): Promise<TournamentSubscriptionDto> {
    return this.engagement.setSubscription(accountId, eventId, false);
  }

  @Get('me/event-favorites')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Избранные турниры текущего аккаунта' })
  @ApiOkResponse({ type: EventFavoritesDto })
  favorites(@CurrentAccountId() accountId: string) {
    return this.engagement.favorites(accountId);
  }

  @Put('me/event-favorites')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Добавить и удалить закладки без перезаписи остальных устройств' })
  @ApiOkResponse({ type: EventFavoritesDto })
  saveFavorites(@CurrentAccountId() accountId: string, @Body() changes: FavoriteChangesDto) {
    return this.engagement.favorites(accountId, changes);
  }

  @Get('me/event-subscriptions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Подписки текущего аккаунта на опубликованные турниры' })
  @ApiOkResponse({ type: EventFeedPageDto })
  listSubscriptions(@CurrentAccountId() accountId: string, @Query() query: CursorQueryDto): Promise<EventFeedPageDto> {
    return this.feed.listEvents(query, accountId, true);
  }
}
