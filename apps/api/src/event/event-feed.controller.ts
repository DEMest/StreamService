import { GlobalBoutsPage, GlobalBoutsQuery, GlobalFiltersDto } from './global-bouts';
import { Controller, Get, Header, Optional, Param, Query, Req, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiParam, ApiResponse, ApiTags,
} from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import type { Response } from 'express';
import { CatalogEventParamsDto, CatalogOptInDto, CatalogProtocolDto, CatalogProtocolQueryDto } from '../catalog/catalog.dto';
import { CatalogService } from '../catalog/catalog.service';
import { ApiErrorDto } from '../common/api/api-error';
import { CursorQueryDto } from '../common/api/cursor';
import { BoutRecordingTimingDto } from './bout-recording-timing.dto';
import {
  AthleteProfileDto, BoutAthleteSuggestionDto, BoutAthleteSuggestionQueryDto, BoutFeedPageDto,
  BoutFeedQueryDto, BoutFilterOptionsDto,
  BoutRecordingParamsDto, EventAthleteParamsDto, EventDetailDto, EventFeedPageDto,
  EventFeedQueryDto, EventParamsDto, EventVenueParamsDto,
} from './event-feed.dto';
import { EventFeedService } from './event-feed.service';
import { OptionalEventSession } from './optional-event-session.guard';

const jpeg = { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } };

@ApiTags('event-feed')
@ApiBadRequestResponse({ type: ApiErrorDto })
@Controller('v1/public/events')
export class EventFeedController {
  constructor(private feed: EventFeedService, @Optional() private readonly catalog?: CatalogService) {}

  @Get()
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Лента опубликованных турниров',
    description: 'В обычной ленте подписки идут первыми, предстоящие — от ближайших, остальные — от новых к старым. '
      + 'В catalog=world по умолчанию сначала показываются открытые эфиры Liga Live и идущие турниры. '
      + 'Состав доступных источников, годы и ошибки чтения указаны в coverage. '
      + 'Передавайте курсор с тем же аккаунтом, режимом и фильтрами. После изменения подписки обновите ленту с первой страницы.',
  })
  @ApiOkResponse({ type: EventFeedPageDto })
  listEvents(@Query() query: EventFeedQueryDto, @Req() req: AccountRequest): Promise<EventFeedPageDto> {
    if (query.catalog === 'world') return this.catalog.list(query, req.accountSession?.accountId);
    return this.feed.listEvents(query, req.accountSession?.accountId);
  }

  @Get(':eventId')
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Шапка турнира и ковры',
    description: 'Для catalog=world или внешнего ID ответ включает сведения каталога. '
      + 'По подтверждённой привязке возвращается локальный ID. Протоколы запрашиваются отдельно.',
  })
  @ApiOkResponse({ type: EventDetailDto })
  @ApiResponse({ status: 503, type: ApiErrorDto, description: 'Не удалось получить внешнюю карточку турнира.' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  getEvent(
    @Param() params: CatalogEventParamsDto, @Req() req: AccountRequest, @Query() query: CatalogOptInDto,
  ): Promise<EventDetailDto> {
    if (query.catalog === 'world' || params.eventId.includes(':')) {
      return this.catalog.getEvent(params.eventId, req.accountSession?.accountId);
    }
    return this.feed.getEvent(params.eventId, req.accountSession?.accountId);
  }

  @Get(':eventId/protocol')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Участники, расписание, схватки или места одной категории официального протокола' })
  @ApiOkResponse({ type: CatalogProtocolDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  @ApiResponse({ status: 503, type: ApiErrorDto })
  protocol(@Param() params: CatalogEventParamsDto, @Query() query: CatalogProtocolQueryDto) {
    return this.catalog.protocol(params.eventId, query);
  }

  @Get(':eventId/bouts')
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Лента схваток турнира',
    description: 'Идущие, затем завершившиеся за последние 15 минут от новых к старым, затем остальные по расписанию. '
      + 'В разделе recordings сначала идут самые недавно завершённые схватки с доступной записью. '
      + 'Условия на фамилию, школу, год рождения и ID проверяются для одного спортсмена схватки.',
  })
  @ApiOkResponse({ type: BoutFeedPageDto })
  @ApiConflictResponse({
    type: ApiErrorDto,
    description: 'BOUT_FEED_CHANGED: порядок ленты изменился. Запросите первую страницу без cursor.',
  })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  listBouts(
    @Param() params: EventParamsDto, @Query() query: BoutFeedQueryDto, @Req() req: AccountRequest,
  ): Promise<BoutFeedPageDto> {
    return this.feed.listBouts(params.eventId, query, req.accountSession?.accountId);
  }

  @Get(':eventId/bouts/:boutId/recording/:endMs/timing')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'История табло для просмотра записи схватки с открытого потока' })
  @ApiOkResponse({ type: BoutRecordingTimingDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  getBoutRecordingTiming(@Param() params: BoutRecordingParamsDto): Promise<BoutRecordingTimingDto> {
    return this.feed.getBoutRecordingTiming(params.eventId, params.boutId, params.endMs);
  }

  @Get(':eventId/bouts/:boutId/recording/:endMs/:file')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Запись схватки с открытого потока' })
  @ApiParam({ name: 'file', enum: ['vod.m3u8', 'download.mp4', 'preview.jpg'] })
  @ApiOkResponse({ content: {
    'application/vnd.apple.mpegurl': { schema: { type: 'string' } },
    'image/jpeg': { schema: { type: 'string', format: 'binary' } },
  } })
  @ApiResponse({ status: 302, description: 'Подписанная ссылка на MP4.' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  serveBoutRecording(@Param() params: BoutRecordingParamsDto, @Param('file') file: string, @Res() res: Response) {
    return this.serveRecording(params, file, res);
  }

  @Get(':eventId/bouts/:boutId/recording/private/:key/:endMs/:file')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Запись схватки с закрытого потока по ключу предпросмотра' })
  @ApiParam({ name: 'file', enum: ['vod.m3u8', 'download.mp4', 'preview.jpg'] })
  @ApiParam({ name: 'key', type: String })
  @ApiOkResponse({ content: {
    'application/vnd.apple.mpegurl': { schema: { type: 'string' } },
    'image/jpeg': { schema: { type: 'string', format: 'binary' } },
  } })
  @ApiResponse({ status: 302, description: 'Подписанная ссылка на MP4.' })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  servePrivateBoutRecording(
    @Param() params: BoutRecordingParamsDto, @Param('file') file: string, @Param('key') key: string, @Res() res: Response,
  ) {
    return this.serveRecording(params, file, res, key);
  }

  private async serveRecording(params: BoutRecordingParamsDto, file: string, res: Response, key?: string) {
    const result = await this.feed.getBoutRecording(params.eventId, params.boutId, params.endMs, file, key);
    if (result.redirect) res.redirect(302, result.redirect);
    else if (result.preview) res.type('image/jpeg').send(result.preview);
    else res.type('application/vnd.apple.mpegurl').send(result.playlist);
  }

  @Get(':eventId/bout-filters')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Весовые категории и школы в расписании турнира' })
  @ApiOkResponse({ type: BoutFilterOptionsDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  getBoutFilterOptions(@Param() params: EventParamsDto): Promise<BoutFilterOptionsDto> {
    return this.feed.getBoutFilterOptions(params.eventId);
  }

  @Get(':eventId/athlete-suggestions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Подсказки поиска спортсменов турнира',
    description: 'До 12 участников подходящих схваток, уникальных по ID. Пустая фамилия даёт пустой результат.',
  })
  @ApiOkResponse({ type: [BoutAthleteSuggestionDto] })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  suggestBoutAthletes(
    @Param() params: EventParamsDto, @Query() query: BoutAthleteSuggestionQueryDto,
  ): Promise<BoutAthleteSuggestionDto[]> {
    return this.feed.suggestBoutAthletes(params.eventId, query);
  }

  @Get(':eventId/poster')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Афиша турнира' })
  @ApiOkResponse({ content: jpeg })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async getPoster(@Param() params: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.feed.getPoster(params.eventId), { type: 'image/jpeg' });
  }

  @Get(':eventId/athletes/:athleteId')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiOperation({
    summary: 'Спортсмен и его схватки на опубликованных турнирах организации',
    description: 'Вход из турнира, в котором выступает спортсмен. Схватки выдаются порциями по устойчивому ID.',
  })
  @ApiOkResponse({ type: AthleteProfileDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  getAthleteProfile(@Param() params: EventAthleteParamsDto, @Query() query: CursorQueryDto): Promise<AthleteProfileDto> {
    return this.feed.getAthleteProfile(params.eventId, params.athleteId, query);
  }

  @Get(':eventId/athletes/:athleteId/photo')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Фотография участника турнира' })
  @ApiOkResponse({ content: jpeg })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async getAthletePhoto(@Param() params: EventAthleteParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.feed.getAthletePhoto(params.eventId, params.athleteId), { type: 'image/jpeg' });
  }

  @Get(':eventId/venues/:venueId/thumbnail')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Полный стоп-кадр открытого эфира ковра или его превью' })
  @ApiOkResponse({ content: jpeg })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async getVenueThumbnail(@Param() params: EventVenueParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.feed.getVenueThumbnail(params.eventId, params.venueId), { type: 'image/jpeg' });
  }

  @Get(':eventId/partner/logo')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async getPartnerLogo(@Param() { eventId }: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.feed.getPartnerLogo(eventId), { type: 'image/jpeg' });
  }
}

@ApiTags('event-feed')
@Controller('v1/public/bouts')
export class GlobalBoutsController {
  constructor(private feed: EventFeedService) {}

  @Get('filters')
  @ApiOkResponse({ type: GlobalFiltersDto })
  filters() {
    return this.feed.globalFilters();
  }

  @Get()
  @OptionalEventSession()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Все схватки: эфиры, расписание, архив. Повторяйте параметры внутри фильтра.' })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiOkResponse({ type: GlobalBoutsPage })
  list(@Query() query: GlobalBoutsQuery, @Req() req: AccountRequest) {
    return this.feed.globalBouts(query, req.accountSession?.accountId);
  }
}
