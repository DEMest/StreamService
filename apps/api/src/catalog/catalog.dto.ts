import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CATALOG_EVENT_ID, SOURCES, type Source } from './catalog-source';

export const MARKERS = ['broadcasting', 'live', 'upcoming', 'finished'] as const;
export type Marker = typeof MARKERS[number];
const PERIODS = ['all', 'today', 'now', 'upcoming', 'past', 'month'] as const;
const SORTS = ['featured', 'recent', 'date'] as const;
const PARTS = ['participants', 'matches', 'schedule', 'standings'] as const;

export class CatalogEventParamsDto {
  @ApiProperty({ pattern: CATALOG_EVENT_ID.source })
  @Matches(CATALOG_EVENT_ID)
  eventId: string;
}

export class CatalogOptInDto {
  @ApiPropertyOptional({ enum: ['world'], description: 'Включить расширенный каталог. Без этого параметра действует прежняя выдача.' })
  @IsOptional() @IsIn(['world'])
  catalog?: 'world';
}

export class CatalogFilterDto {
  @ApiPropertyOptional({ enum: SOURCES })
  @IsOptional() @IsIn(SOURCES)
  source?: Source;

  @ApiPropertyOptional({ maxLength: 80, description: 'Страна или двухбуквенный код.' })
  @IsOptional() @IsString() @MaxLength(80)
  country?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  discipline?: string;

  @ApiPropertyOptional({ maxLength: 50 })
  @IsOptional() @IsString() @MaxLength(50)
  ageGroup?: string;

  @ApiPropertyOptional({ enum: ['1'], description: 'Только с публичными записями.' })
  @IsOptional() @IsIn(['1'])
  recordings?: '1';
}

export class CatalogCalendarDto extends CatalogFilterDto {
  @ApiPropertyOptional({ enum: ['world'], description: 'Общий календарь и карта. Остальные расширенные фильтры применяются в этом режиме.' })
  @IsOptional() @IsIn(['world'])
  catalog?: 'world';

  @ApiPropertyOptional({ enum: PERIODS, description: 'now требует подтверждённого проведения, today проверяет даты турнира.' })
  @IsOptional() @IsIn(PERIODS)
  period?: typeof PERIODS[number];

  @ApiPropertyOptional({ type: 'integer', minimum: 1896, maximum: 2100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1896) @Max(2100)
  year?: number;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\d$/)
  from?: string;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\d$/)
  to?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional() @IsString() @MaxLength(32)
  level?: string;

  @ApiPropertyOptional({ enum: ['1'], description: 'Только доступные зрителю прямые трансляции.' })
  @IsOptional() @IsIn(['1'])
  broadcast?: '1';
}

export class CatalogListDto extends CatalogCalendarDto {
  @ApiPropertyOptional({ enum: ['1'], description: 'Мои подписки на турниры. Без активной сессии список пуст.' })
  @IsOptional() @IsIn(['1'])
  subscriptions?: '1';

  @ApiPropertyOptional({
    enum: SORTS,
    description: 'featured — с приоритетом эфиров, date — по возрастанию даты начала, recent — от недавних по дате окончания.',
  })
  @IsOptional() @IsIn(SORTS)
  sort?: typeof SORTS[number];
}

export class CatalogCoverageDto {
  @ApiProperty({ enum: SOURCES, isArray: true }) enabled: Source[];
  @ApiProperty({ enum: SOURCES, isArray: true }) unavailable: Source[];
  @ApiPropertyOptional({ type: [Number], description: 'Фактически прочитанные годы международного календаря.' }) years?: number[];
  @ApiPropertyOptional({ type: [Number] }) historicalYears?: number[];
  @ApiPropertyOptional({ type: 'integer' }) withoutCoordinates?: number;
  @ApiPropertyOptional({ description: 'Внешняя выдача ограничена загруженными страницами.' }) partial?: boolean;
}

export class CatalogCategoryDto {
  @ApiProperty() id: string;
  @ApiProperty() label: string;
  @ApiPropertyOptional({ type: 'integer' }) entries?: number;
  @ApiPropertyOptional({ type: 'integer' }) matches?: number;
  @ApiPropertyOptional() bracket?: boolean;
}

export class CatalogEventDto {
  @ApiProperty({ enum: SOURCES }) source: Source;
  @ApiPropertyOptional({ description: 'Подтверждённое соответствие или идентификатор внешней карточки.' }) externalRef?: string;
  @ApiProperty({ enum: MARKERS }) marker: Marker;
  @ApiProperty({ description: 'Дата попадает в календарный период, проведение ещё не подтверждено.' }) calendarNow: boolean;
  @ApiPropertyOptional() country?: string;
  @ApiPropertyOptional() countryCode?: string;
  @ApiPropertyOptional() lat?: number;
  @ApiPropertyOptional() lng?: number;
  @ApiPropertyOptional({ description: 'Координаты найдены по городу, точное место не указано.' }) cityLevel?: boolean;
  @ApiProperty({ type: [String] }) disciplines: string[];
  @ApiProperty({ type: [String] }) ageGroups: string[];
  @ApiPropertyOptional({ type: 'integer' }) participantCount?: number;
  @ApiProperty({ type: 'integer' }) venueCount: number;
  @ApiProperty({ type: 'integer' }) liveCount: number;
  @ApiPropertyOptional({ type: 'integer' }) firstLiveVenue?: number;
  @ApiProperty({ type: 'integer' }) recordingCount: number;
  @ApiPropertyOptional() firstRecordingBoutId?: string;
  @ApiProperty({ type: 'integer' }) boutCount: number;
  @ApiProperty({ type: 'integer' }) finishedCount: number;
  @ApiPropertyOptional() thumbnailUrl?: string;
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 4, description: 'Четверть составного кадра превью ковра.' })
  thumbnailQuad?: number;
  @ApiPropertyOptional() officialUrl?: string;
  @ApiPropertyOptional() resultsUrl?: string;
  @ApiPropertyOptional() scheduleUrl?: string;
  @ApiPropertyOptional({ type: [CatalogCategoryDto] }) categories?: CatalogCategoryDto[];
  @ApiPropertyOptional() unavailable?: boolean;
}

export class CatalogProtocolQueryDto {
  @ApiProperty({ enum: PARTS })
  @IsIn(PARTS)
  part: typeof PARTS[number];

  @ApiPropertyOptional({ description: 'ID категории из карточки соревнования.' })
  @IsOptional() @Matches(/^[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{1,64}$/)
  category?: string;
}

export class CatalogCompetitorDto {
  @ApiPropertyOptional() id?: string;
  @ApiProperty() firstName: string;
  @ApiProperty() lastName: string;
  @ApiPropertyOptional() country?: string;
  @ApiPropertyOptional() countryCode?: string;
  @ApiPropertyOptional({ type: 'integer' }) rank?: number;
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional() discipline?: string;
  @ApiPropertyOptional() ageGroup?: string;
}

export class CatalogMatchDto {
  @ApiPropertyOptional({ type: 'integer' }) number?: number;
  @ApiPropertyOptional() mat?: string;
  @ApiPropertyOptional() round?: string;
  @ApiPropertyOptional() roundOrder?: number;
  @ApiPropertyOptional() order?: number;
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional({ type: CatalogCompetitorDto }) red?: CatalogCompetitorDto;
  @ApiPropertyOptional({ type: CatalogCompetitorDto }) blue?: CatalogCompetitorDto;
  @ApiPropertyOptional() redScore?: number;
  @ApiPropertyOptional() blueScore?: number;
  @ApiPropertyOptional({ enum: ['red', 'blue'] }) winner?: 'red' | 'blue';
  @ApiPropertyOptional() victoryMethod?: string;
  @ApiPropertyOptional() durationSeconds?: number;
  @ApiPropertyOptional({ format: 'date-time' }) scheduledAt?: string;
  @ApiProperty() finished: boolean;
}

export class CatalogStandingDto {
  @ApiProperty({ type: CatalogCompetitorDto }) athlete: CatalogCompetitorDto;
  @ApiProperty() place: number;
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional() wins?: number;
  @ApiPropertyOptional() losses?: number;
}

export class CatalogProtocolDto {
  @ApiPropertyOptional({ type: [CatalogCompetitorDto] }) participants?: CatalogCompetitorDto[];
  @ApiPropertyOptional({ type: [CatalogMatchDto] }) matches?: CatalogMatchDto[];
  @ApiPropertyOptional({ type: [CatalogStandingDto] }) standings?: CatalogStandingDto[];
}
