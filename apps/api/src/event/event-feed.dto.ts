import { ApiExtraModels, ApiProperty, ApiPropertyOptional, getSchemaPath, IntersectionType, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CatalogCoverageDto, CatalogEventDto, CatalogListDto } from '../catalog/catalog.dto';
import { MultiviewLayoutDto } from '../common/viewer-layout.dto';
import { CursorPage, CursorQueryDto } from '../common/api/cursor';
import { BoutStatus } from './bout-status';
import { EventPartnerDto } from './event-partner.dto';
import { EVENT_STATUSES, type EventStatus } from './event-status';
import { BoutRecentActionDto, BoutResultDto } from './scoreboard.dto';

export const EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export class EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  eventId: string;
}

export class EventAthleteParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  athleteId: string;
}

export class EventVenueParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  venueId: string;
}

export class EventBoutParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  boutId: string;
}

export class BoutRecordingParamsDto extends EventBoutParamsDto {
  @ApiProperty({ pattern: '^\\d{13}$', description: 'Время окончания схватки в миллисекундах Unix.' })
  @Matches(/^\d{13}$/)
  endMs: string;
}

export class BoutFilterQueryDto {
  @ApiPropertyOptional({ maxLength: 100, description: 'Часть фамилии спортсмена, без учёта регистра.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 2147483647, description: 'Номер ковра.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  venueNumber?: number;

  @ApiPropertyOptional({ maxLength: 100, description: 'Весовая категория.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  weightClass?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Школа.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  school?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1900, maximum: 2100, description: 'Год рождения.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  birthYear?: number;

  @ApiPropertyOptional({
    pattern: EVENT_ID_PATTERN.source,
    description: 'ID спортсмена из подсказки. Условия на спортсмена должны выполняться для одного угла.',
  })
  @IsOptional()
  @Matches(EVENT_ID_PATTERN)
  athleteId?: string;
}

export class BoutAthleteSuggestionQueryDto extends OmitType(BoutFilterQueryDto, ['athleteId'] as const) {}

export class BoutFeedQueryDto extends IntersectionType(CursorQueryDto, BoutFilterQueryDto) {
  @ApiPropertyOptional({ enum: ['matches', 'results', 'recordings', 'schedule'], description: 'Раздел каталога. Годы рождения углов в этом режиме скрыты.' })
  @IsOptional() @IsIn(['matches', 'results', 'recordings', 'schedule'])
  section?: 'matches' | 'results' | 'recordings' | 'schedule';

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source, description: 'Обновить одну карточку по ID схватки.' })
  @IsOptional()
  @Matches(EVENT_ID_PATTERN)
  boutId?: string;
}

export class BoutFilterOptionsDto {
  @ApiProperty({ type: [String] })
  weightClasses: string[];

  @ApiProperty({ type: [String] })
  schools: string[];
}

const EVENT_MODES = ['live', 'archive', 'upcoming'] as const;

export class EventFeedQueryDto extends IntersectionType(CursorQueryDto, CatalogListDto) {
  @ApiPropertyOptional({ enum: EVENT_MODES, description: 'live — идущие, archive — завершённые, upcoming — ещё не начавшиеся. Без режима — все.' })
  @IsOptional()
  @IsIn(EVENT_MODES)
  mode?: (typeof EVENT_MODES)[number];

  @ApiPropertyOptional({ maxLength: 100, description: 'Поиск по части названия или города. В catalog=world также по стране, году, дисциплине и местному составу.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Вид спорта целиком, без учёта регистра. В catalog=world допускается часть названия.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sport?: string;

  @ApiPropertyOptional({ maxLength: 32, description: 'Код региона целиком, без учёта регистра.' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  regionCode?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Поиск по части фамилии спортсмена.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Весовая категория схватки целиком, без учёта регистра.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  weightClass?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1900, maximum: 2100, description: 'Год рождения.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  birthYear?: number;
}

export class EventAthleteDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  firstName: string;

  @ApiProperty()
  lastName: string;

  @ApiProperty({ type: String, nullable: true })
  school: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  birthYear: number | null;

  @ApiProperty({ type: String, nullable: true })
  photoUrl: string | null;
}

export class BoutAthleteSuggestionDto extends OmitType(EventAthleteDto, ['photoUrl'] as const) {}

const nullableObject = (model: typeof EventAthleteDto | typeof BoutScoreDto) => ({
  type: Object,
  oneOf: [{ $ref: getSchemaPath(model) }, { type: 'object' as const, nullable: true, enum: [null] }],
});

@ApiExtraModels(EventAthleteDto)
export class BoutScoreDto extends BoutResultDto {
  @ApiProperty({ enum: ['waiting', 'live', 'finished'], description: 'Неизвестное значение показывается как waiting.' })
  status: BoutStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt: Date | null;

  @ApiProperty(nullableObject(EventAthleteDto))
  redAthlete: EventAthleteDto | null;

  @ApiProperty(nullableObject(EventAthleteDto))
  blueAthlete: EventAthleteDto | null;

  @ApiPropertyOptional({
    type: String, nullable: true, description: 'Подпись красного угла быстрой схватки без профиля спортсмена.',
  })
  redLabel?: string | null;

  @ApiPropertyOptional({
    type: String, nullable: true, description: 'Подпись синего угла быстрой схватки без профиля спортсмена.',
  })
  blueLabel?: string | null;
}

@ApiExtraModels(BoutScoreDto)
export class EventVenueSummaryDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: 'integer' })
  number: number;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty(nullableObject(BoutScoreDto))
  liveBout: BoutScoreDto | null;
}

export class EventVenueDto extends EventVenueSummaryDto {
  @ApiProperty({ type: String, nullable: true, description: 'HLS только для открытого эфира ковра.' })
  hlsUrl: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Стоп-кадр эфира или загруженное превью потока, если доступно.' })
  thumbnailUrl: string | null;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 4, nullable: true, description: 'Четверть кадра. Без кадрирования — null.' })
  quad: number | null;
}

export class EventCardDto {
  @ApiPropertyOptional({ type: CatalogEventDto })
  catalog?: CatalogEventDto;

  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  sport: string;

  @ApiProperty({ type: 'integer', nullable: true })
  birthYearFrom: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  birthYearTo: number | null;

  @ApiProperty({ description: 'Уровень турнира: international, regional или local. Для неизвестного значения используется оформление local.' })
  level: string;

  @ApiProperty({ format: 'date' })
  startsOn: string;

  @ApiProperty({ format: 'date' })
  endsOn: string;

  @ApiPropertyOptional({ description: 'Если true, даты уточняются. У старых клиентов остаётся день создания карточки.' })
  datesPending?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Плановое начало по местному времени, ЧЧ:ММ.' })
  plannedStartTime?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Плановое окончание по местному времени, ЧЧ:ММ.' })
  plannedEndTime?: string | null;

  @ApiProperty({ type: String, nullable: true })
  timeZone: string | null;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  @ApiProperty({ type: String, nullable: true })
  regionCode: string | null;

  @ApiProperty({ type: String, nullable: true })
  posterUrl: string | null;

  @ApiProperty()
  isLive: boolean;

  @ApiProperty({ enum: EVENT_STATUSES, enumName: 'EventStatus' })
  status: EventStatus;

  @ApiProperty({ description: 'Подписан ли текущий аккаунт. Для гостя false.' })
  subscribed: boolean;
}

export class EventFeedCardDto extends EventCardDto {
  @ApiPropertyOptional({ description: 'На турнире есть хотя бы одна открытая камера в эфире.' })
  hasLiveVideo?: boolean;

  @ApiProperty({ type: [EventVenueSummaryDto], description: 'Ковры и текущие схватки идущего турнира.' })
  venues: EventVenueSummaryDto[];
}

export class EventDetailDto extends EventCardDto {
  @ApiPropertyOptional({ type: MultiviewLayoutDto }) multiviewLayout?: MultiviewLayoutDto;
  @ApiProperty({ type: EventPartnerDto, nullable: true })
  partner: EventPartnerDto | null;

  @ApiProperty({ type: [EventVenueDto] })
  venues: EventVenueDto[];
}

export class BoutRecordingDto {
  @ApiProperty({ description: 'HLS-плейлист записи схватки.' })
  hlsUrl: string;

  @ApiPropertyOptional({ description: 'Кадр из клипа. Если обложки нет, адрес вернёт 404.' })
  previewUrl?: string;

  @ApiPropertyOptional({ description: 'Для записи есть история судейского табло.' })
  hasTiming?: boolean;

  @ApiPropertyOptional({ description: 'В клипе сохранилось только начало схватки до обрыва записи.' })
  partial?: boolean;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 4, nullable: true })
  quad: number | null;
}

export class BoutCardDto extends BoutScoreDto {
  @ApiPropertyOptional({ description: 'Стадия схватки из расписания UWW Arena, если она известна.' })
  stage?: string;

  @ApiProperty({ description: 'Поставил ли текущий аккаунт лайк. Для гостя false.' })
  liked: boolean;

  @ApiProperty({ type: 'integer', minimum: 0 })
  likeCount: number;

  @ApiProperty({ type: BoutRecordingDto, nullable: true, description: 'Готовая запись с открытого потока.' })
  recording: BoutRecordingDto | null;

  @ApiProperty({ required: true })
  revision: number;

  @ApiProperty({ type: [BoutRecentActionDto], description: 'До трёх действий, от последнего к первому.' })
  recentActions: BoutRecentActionDto[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledAt: Date | null;

  @ApiProperty({ type: 'integer', nullable: true })
  sequence: number | null;

  @ApiProperty({ type: String, nullable: true })
  weightClass: string | null;

  @ApiProperty({ required: true })
  venueId: string;

  @ApiProperty({ type: 'integer' })
  venueNumber: number;

  @ApiProperty({ type: String, nullable: true, description: 'HLS открытого эфира ковра, если он идёт.' })
  hlsUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  thumbnailUrl: string | null;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 4, nullable: true })
  quad: number | null;
}

export class EventFeedPageDto extends CursorPage(EventFeedCardDto) {
  @ApiPropertyOptional({ type: CatalogCoverageDto }) coverage?: CatalogCoverageDto;
}

export class BoutFeedPageDto extends CursorPage(BoutCardDto) {}

export class AthleteBoutDto extends BoutScoreDto {
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional() hasRecording?: boolean;
  @ApiPropertyOptional({ format: 'date' }) eventDate?: string;

  @ApiProperty()
  eventId: string;

  @ApiProperty()
  eventTitle: string;

  @ApiProperty({ type: 'integer' })
  venueNumber: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledAt: Date | null;
}

export class AthleteBoutPageDto extends CursorPage(AthleteBoutDto) {}

export class AthleteProfileDto {
  @ApiProperty({ type: EventAthleteDto })
  athlete: EventAthleteDto;

  @ApiProperty({ type: AthleteBoutPageDto })
  bouts: AthleteBoutPageDto;
}
