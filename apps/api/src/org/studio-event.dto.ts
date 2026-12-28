import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { UWW_ATHLETE, UWW_EVENT } from '../catalog/catalog-source';
import { MultiviewLayoutDto } from '../common/viewer-layout.dto';
import { CursorPage, CursorQueryDto } from '../common/api/cursor';
import { AccountOrganizationDto } from '../auth/account.dto';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { EventPartnerDto } from '../event/event-partner.dto';

export const EVENT_LEVELS = ['local', 'regional', 'international'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class StudioEventInputDto {
  @ApiPropertyOptional({ type: String, nullable: true, pattern: UWW_EVENT.source,
    description: 'Подтверждённый выбор организатора. null снимает привязку, пропуск сохраняет её.' })
  @IsOptional() @Matches(UWW_EVENT) catalogRef?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(80) discipline?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(40) ageGroup?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 160, nullable: true })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(160)
  title?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 100, nullable: true })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(100)
  sport?: string | null;

  @ApiPropertyOptional({ enum: EVENT_LEVELS, nullable: true }) @IsOptional() @IsIn(EVENT_LEVELS)
  level?: (typeof EVENT_LEVELS)[number] | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true }) @IsOptional() @Matches(DATE)
  startsOn?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true }) @IsOptional() @Matches(DATE)
  endsOn?: string | null;

  @ApiPropertyOptional({ type: String, pattern: CLOCK.source, nullable: true }) @IsOptional() @Matches(CLOCK)
  plannedStartTime?: string | null;

  @ApiPropertyOptional({ type: String, pattern: CLOCK.source, nullable: true }) @IsOptional() @Matches(CLOCK)
  plannedEndTime?: string | null;

  @ApiPropertyOptional({ type: String, example: 'Asia/Novosibirsk', nullable: true })
  @IsOptional() @IsString() @MaxLength(64)
  timeZone?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 100, nullable: true })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(100)
  city?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 200, nullable: true })
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(200)
  address?: string | null;

  @ApiPropertyOptional({ type: Number, minimum: -90, maximum: 90, nullable: true })
  @IsOptional() @IsNumber() @Min(-90) @Max(90)
  lat?: number | null;

  @ApiPropertyOptional({ type: Number, minimum: -180, maximum: 180, nullable: true })
  @IsOptional() @IsNumber() @Min(-180) @Max(180)
  lng?: number | null;

  @ApiPropertyOptional({ type: String, maxLength: 32, nullable: true })
  @IsOptional() @IsString() @MaxLength(32)
  regionCode?: string | null;
}

export class StudioAssistantInputDto {
  @ApiProperty({ maxLength: 2000 }) @IsString() @Matches(/\S/) @MaxLength(2000)
  prompt: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined) @Matches(EVENT_ID_PATTERN)
  eventId?: string;

  @ApiPropertyOptional({ description: 'Пояс устройства для слов «сегодня» и «завтра».' })
  @IsOptional() @IsString() @MaxLength(64)
  timeZone?: string;
}

export class StudioAssistantStatusDto {
  @ApiProperty() enabled: boolean;
  @ApiPropertyOptional() testPaymentsEnabled?: boolean;
  @ApiPropertyOptional({ description: 'Проверить незавершённое продление при открытии истории.' }) paymentPending?: boolean;
  @ApiPropertyOptional({ format: 'date-time' }) validUntil?: string;
  @ApiPropertyOptional() answerLimit?: number;
  @ApiPropertyOptional() answersRemaining?: number;
}

export class StudioAssistantMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] }) role: 'user' | 'assistant';
  @ApiProperty() content: string;
}

export class StudioArticleDto {
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty() body: string;
}

export class StudioVenueInputDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 2147483647 })
  @IsInt() @Min(1) @Max(2147483647)
  number: number;

  @ApiPropertyOptional({ type: String, maxLength: 100, nullable: true })
  @IsOptional() @IsString() @MaxLength(100)
  name?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional() @Matches(EVENT_ID_PATTERN)
  streamId?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 4, nullable: true })
  @IsOptional() @IsInt() @Min(1) @Max(4)
  quad?: number | null;
}

export class StudioAthleteInputDto {
  @ApiPropertyOptional({ type: String, nullable: true, pattern: UWW_ATHLETE.source,
    description: 'Подтверждённый выбор при создании пары или правке профиля. Отвязка — null в профиле.' })
  @IsOptional() @Matches(UWW_ATHLETE) catalogRef?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: '^[A-Z]{2}$' })
  @IsOptional() @Matches(/^[A-Z]{2}$/) countryCode?: string | null;

  @ApiProperty({ maxLength: 100 }) @IsString() @Matches(/\S/) @MaxLength(100)
  lastName: string;

  @ApiProperty({ maxLength: 100 }) @IsString() @Matches(/\S/) @MaxLength(100)
  firstName: string;

  @ApiPropertyOptional({ type: String, maxLength: 100, nullable: true })
  @IsOptional() @IsString() @MaxLength(100)
  school?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1900, maximum: 2100, nullable: true })
  @IsOptional() @IsInt() @Min(1900) @Max(2100)
  birthYear?: number | null;
}

export class StudioCornerInputDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @Matches(EVENT_ID_PATTERN)
  athleteId?: string;

  @ApiPropertyOptional({ type: StudioAthleteInputDto })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => StudioAthleteInputDto)
  athlete?: StudioAthleteInputDto;
}

export class StudioBoutInputDto {
  @ApiProperty() @Matches(EVENT_ID_PATTERN)
  venueId: string;

  @ApiPropertyOptional({ type: String, pattern: LOCAL_TIME.source, nullable: true, description: 'Время в поясе турнира.' })
  @IsOptional() @Matches(LOCAL_TIME)
  localTime?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 100, nullable: true })
  @IsOptional() @IsString() @MaxLength(100)
  weightClass?: string | null;

  @ApiProperty({ type: StudioCornerInputDto }) @IsObject() @ValidateNested() @Type(() => StudioCornerInputDto)
  red: StudioCornerInputDto;

  @ApiProperty({ type: StudioCornerInputDto }) @IsObject() @ValidateNested() @Type(() => StudioCornerInputDto)
  blue: StudioCornerInputDto;
}

export class StudioImportDto {
  @ApiProperty({ format: 'uuid', description: 'Один ключ на загрузку. Повтор того же запроса не добавляет схватки повторно.' })
  @IsUUID('4')
  importId: string;

  @ApiProperty({ type: [StudioBoutInputDto], minItems: 1, maxItems: 100 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => StudioBoutInputDto)
  bouts: StudioBoutInputDto[];
}

export class StudioAthleteParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source }) @Matches(EVENT_ID_PATTERN)
  athleteId: string;
}

export class StudioImageInputDto {
  @ApiProperty({ type: String, format: 'binary', description: 'JPEG, PNG или WebP до 2 МБ.' })
  file: string;
}

export class StudioPartnerInputDto {
  @ApiProperty({ maxLength: 160 })
  @IsString() @Matches(/^[^\r\n\u2028\u2029]*\S[^\r\n\u2028\u2029]*$/u) @MaxLength(160)
  text: string;

  @ApiProperty({ maxLength: 2048, description: 'HTTP(S) или путь к каналу вида /watch/организация/поток.' })
  @IsString() @MaxLength(2048)
  link: string;

  @ApiPropertyOptional({ type: String, format: 'binary', description: 'JPEG, PNG или WebP до 2 МБ. Обязателен при создании.' })
  file?: string;
}

export class StudioSavedDto {
  @ApiProperty()
  id: string;
}

export class StudioImportedDto {
  @ApiProperty({ type: 'integer' })
  count: number;
}

export class StudioEventSummaryDto extends StudioSavedDto {
  @ApiProperty() title: string;
  @ApiPropertyOptional({ description: 'Если true, даты ещё не заданы. В startsOn и endsOn для совместимости передан день создания.' })
  datesPending?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, pattern: CLOCK.source }) plannedStartTime?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, pattern: CLOCK.source }) plannedEndTime?: string | null;
  @ApiProperty({ type: String, nullable: true }) timeZone: string | null;
  @ApiProperty({ type: String, format: 'date' }) startsOn: string;
  @ApiProperty({ type: String, format: 'date' }) endsOn: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) publishedAt: string | null;
}

export class StudioEventQueryDto {
  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source, description: 'Обязательно для исполнителя.' })
  @IsOptional() @Matches(EVENT_ID_PATTERN)
  eventId?: string;
}

export class StudioExecutorParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source }) @Matches(EVENT_ID_PATTERN) executorId: string;
}

export class StudioExecutorInvitationParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source }) @Matches(EVENT_ID_PATTERN) invitationId: string;
}

export class StudioExecutorPreviewDto {
  @ApiProperty() orgName: string;
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) publicId: string | null;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty() open: boolean;
}

export class StudioExecutorVersionDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  @Type(() => Number) @IsInt() @Min(1) version: number;
}

export class StudioExecutorEventDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source }) @Matches(EVENT_ID_PATTERN) eventId: string;
  @ApiProperty() @IsBoolean() canAssignSecretaries: boolean;
  @ApiPropertyOptional({ description: 'Разрешить личные чаты этого турнира за счёт пакета организации.' })
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() canUseAssistant?: boolean;
}

export class StudioExecutorInputDto {
  @ApiPropertyOptional({ maxLength: 32, description: 'Публичный ID. Без ID и почты создаётся открытая ссылка.' })
  @ValidateIf((_body, value) => value !== undefined)
  @IsString() @MaxLength(32) publicId?: string;

  @ApiPropertyOptional({ format: 'email', maxLength: 254 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @ValidateIf((_body, value) => value !== undefined)
  @IsEmail() @MaxLength(254) email?: string;

  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Matches(/^[^\x00-\x1f\x7f]+$/u) @MaxLength(80)
  nickname: string;

  @ApiPropertyOptional({ type: [StudioExecutorEventDto], maxItems: 500 })
  @ValidateIf((_body, value) => value !== undefined)
  @IsArray() @ArrayMaxSize(500) @ArrayUnique(item => item?.eventId)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => StudioExecutorEventDto)
  events?: StudioExecutorEventDto[];

  @ApiPropertyOptional({ type: [String], maxItems: 500 })
  @ValidateIf((_body, value) => value !== undefined)
  @IsArray() @ArrayUnique() @ArrayMaxSize(500) @Matches(EVENT_ID_PATTERN, { each: true })
  streamIds?: string[];

  @ApiPropertyOptional() @ValidateIf((_body, value) => value !== undefined) @IsBoolean()
  createDraft?: boolean;

  @ApiPropertyOptional() @ValidateIf((_body, value) => value !== undefined) @IsBoolean()
  draftCanAssignSecretaries?: boolean;

  @ApiPropertyOptional() @ValidateIf((_body, value) => value !== undefined) @IsBoolean()
  draftCanUseAssistant?: boolean;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source, deprecated: true,
    description: 'Совместимость с приглашениями на один турнир.' })
  @ValidateIf((_body, value) => value !== undefined) @Matches(EVENT_ID_PATTERN)
  eventId?: string;
}

export class StudioExecutorPatchDto extends StudioExecutorInputDto {
  @ApiProperty({ type: 'integer', minimum: 1 }) @IsInt() @Min(1) version: number;
}

export class StudioExecutorAcceptDto {
  @ApiPropertyOptional({ description: 'Явно отправить заявку по открытой ссылке после предпросмотра.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean() requestAccess?: boolean;

  @ApiPropertyOptional({ minLength: 43, maxLength: 43, writeOnly: true })
  @ValidateIf((_body, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token?: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_body, value) => value !== undefined)
  @Matches(EVENT_ID_PATTERN) invitationId?: string;
}

export class StudioExecutorLinkDto extends StudioSavedDto {
  @ApiPropertyOptional({ format: 'uri' }) link?: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
}

export class StudioExecutorUpdatedDto {
  @ApiPropertyOptional({ type: StudioExecutorLinkDto, description: 'При изменении ожидающего приглашения старая ссылка аннулируется.' })
  invitation?: StudioExecutorLinkDto;
}

export class StudioExecutorAcceptedDto extends StudioSavedDto {
  @ApiPropertyOptional({ enum: ['events', 'channels', 'requested'] }) section?: 'events' | 'channels' | 'requested';
}

export class StudioExecutorApplicantDto {
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) publicId: string | null;
}

export class StudioExecutorInboxEventDto extends StudioSavedDto {
  @ApiProperty() title: string;
  @ApiProperty() canAssignSecretaries: boolean;
  @ApiPropertyOptional() canUseAssistant?: boolean;
}

export class StudioExecutorInboxStreamDto extends StudioSavedDto {
  @ApiProperty() name: string;
}

export class StudioExecutorAssignmentDto extends StudioSavedDto {
  @ApiProperty() orgName: string;
  @ApiProperty({ type: 'integer' }) version: number;
}

export class StudioExecutorInvitationDto extends StudioSavedDto {
  @ApiProperty() orgName: string;
  @ApiProperty() nickname: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({ enum: ['pending', 'requested'] }) status: 'pending' | 'requested';
  @ApiProperty({ type: [StudioExecutorInboxEventDto] }) events: StudioExecutorInboxEventDto[];
  @ApiProperty({ type: [StudioExecutorInboxStreamDto] }) streams: StudioExecutorInboxStreamDto[];
}

export class StudioExecutorInboxDto {
  @ApiProperty({ type: [StudioExecutorInvitationDto] }) invitations: StudioExecutorInvitationDto[];
  @ApiProperty({ type: [StudioExecutorAssignmentDto] }) assignments: StudioExecutorAssignmentDto[];
}

export class StudioPendingSecretariesDto {
  @ApiProperty() eventId: string;
  @ApiProperty({ type: 'integer' }) count: number;
}

export class StudioExecutorDto extends StudioSavedDto {
  @ApiPropertyOptional({ enum: ['open', 'email', 'publicId'] }) invitationType?: 'open' | 'email' | 'publicId';
  @ApiPropertyOptional({ type: StudioExecutorApplicantDto }) requestedBy?: StudioExecutorApplicantDto;
  @ApiPropertyOptional() email?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) publicId?: string | null;
  @ApiPropertyOptional({ type: [StudioPendingSecretariesDto] }) pendingSecretaryInvitations?: StudioPendingSecretariesDto[];
  @ApiProperty() nickname: string;
  @ApiProperty({ type: 'integer' }) version: number;
  @ApiProperty({ type: String, nullable: true }) displayName: string | null;
  @ApiProperty({ type: String, nullable: true }) accountId: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiresAt: string | null;
  @ApiProperty({ type: [StudioExecutorEventDto] }) events: StudioExecutorEventDto[];
  @ApiProperty({ type: [String] }) streamIds: string[];
}

export class StudioAccessEventDto extends StudioSavedDto {
  @ApiProperty() title: string;
  @ApiProperty({ format: 'date' }) startsOn: string;
  @ApiProperty() datesPending: boolean;
}

export class StudioAccessStreamDto extends StudioSavedDto {
  @ApiProperty() name: string;
  @ApiProperty() slug: string;
  @ApiProperty() isPublic: boolean;
}

export class StudioAccessDto {
  @ApiProperty() orgName: string;
  @ApiProperty({ type: [StudioExecutorDto] }) executors: StudioExecutorDto[];
  @ApiProperty({ type: [StudioAccessEventDto] }) events: StudioAccessEventDto[];
  @ApiProperty({ type: [StudioAccessStreamDto] }) streams: StudioAccessStreamDto[];
}

export class StudioExecutionDto extends StudioSavedDto {
  @ApiProperty() canAssignSecretaries: boolean;
  @ApiPropertyOptional() canUseAssistant?: boolean;
  @ApiProperty() nickname: string;
  @ApiProperty() pending: boolean;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiresAt: string | null;
}

export class StudioEventListItemDto extends StudioEventSummaryDto {
  @ApiPropertyOptional() sport?: string;
  @ApiPropertyOptional() discipline?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) posterUrl?: string | null;
  @ApiProperty() orgName: string;
  @ApiProperty({ type: [StudioExecutionDto] }) executions: StudioExecutionDto[];
  @ApiProperty({ type: StudioExecutionDto, nullable: true, deprecated: true }) execution: StudioExecutionDto | null;
}

export class StudioEventsQueryDto extends CursorQueryDto {
  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(EVENT_ID_PATTERN) orgId?: string;
}

export class StudioEventPageDto extends CursorPage(StudioEventListItemDto) {
  @ApiPropertyOptional({ type: [AccountOrganizationDto] }) organizations?: AccountOrganizationDto[];
  @ApiProperty() delegated: boolean;
  @ApiPropertyOptional() hasDelegatedStreams?: boolean;
}

export class StudioVenueStreamDto extends StudioSavedDto {
  @ApiProperty() name: string;
  @ApiProperty() slug: string;
  @ApiProperty() feedMode: string;
  @ApiProperty() isPublic: boolean;
  @ApiProperty() isLive: boolean;
  @ApiProperty() hasPreview: boolean;
}

export class StudioTournamentVenueDto extends StudioSavedDto {
  @ApiPropertyOptional() streamLocked?: boolean;
  @ApiProperty({ type: 'integer' }) number: number;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, nullable: true }) streamId: string | null;
  @ApiProperty({ type: 'integer', nullable: true }) quad: number | null;
}

export class StudioAthleteDto extends StudioSavedDto {
  @ApiPropertyOptional() catalogRef?: string;
  @ApiPropertyOptional() countryCode?: string;
  @ApiProperty() lastName: string;
  @ApiProperty() firstName: string;
  @ApiProperty({ type: String, nullable: true }) school: string | null;
  @ApiProperty({ type: 'integer', nullable: true }) birthYear: number | null;
  @ApiProperty({ type: String, nullable: true }) photoUrl: string | null;
}

export class StudioScheduledBoutDto extends StudioSavedDto {
  @ApiProperty() venueId: string;
  @ApiProperty({ type: 'integer', nullable: true }) sequence: number | null;
  @ApiProperty({ type: String, nullable: true, pattern: LOCAL_TIME.source }) localTime: string | null;
  @ApiProperty({ type: String, nullable: true }) weightClass: string | null;
  @ApiProperty({ type: StudioAthleteDto, nullable: true }) red: StudioAthleteDto | null;
  @ApiProperty({ type: StudioAthleteDto, nullable: true }) blue: StudioAthleteDto | null;
  @ApiPropertyOptional({
    enum: ['semifinal', 'bronze', 'final'],
    description: 'Раунд Arena, который можно опубликовать до определения обоих участников.',
  })
  pendingArenaRound?: 'semifinal' | 'bronze' | 'final';
  @ApiPropertyOptional({ description: 'Схватка запущена на ковре без расписания.' }) quickStart?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) redLabel?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) blueLabel?: string | null;
  @ApiProperty({ enum: ['waiting', 'live', 'finished'] }) status: 'waiting' | 'live' | 'finished';
}

export class StudioTournamentDto extends StudioEventSummaryDto {
  @ApiPropertyOptional() delegated?: boolean;
  @ApiPropertyOptional() catalogRef?: string;
  @ApiPropertyOptional() discipline?: string;
  @ApiPropertyOptional() ageGroup?: string;
  @ApiPropertyOptional({ type: MultiviewLayoutDto }) multiviewLayout?: MultiviewLayoutDto;
  @ApiProperty() sport: string;
  @ApiProperty() level: string;
  @ApiPropertyOptional({ type: [StudioAssistantMessageDto] }) assistantMessages?: StudioAssistantMessageDto[];
  @ApiProperty({ type: String, nullable: true }) city: string | null;
  @ApiProperty({ type: String, nullable: true }) address: string | null;
  @ApiProperty({ type: Number, nullable: true }) lat: number | null;
  @ApiProperty({ type: Number, nullable: true }) lng: number | null;
  @ApiProperty({ type: String, nullable: true }) regionCode: string | null;
  @ApiProperty({ type: String, nullable: true }) posterUrl: string | null;
  @ApiProperty({ type: EventPartnerDto, nullable: true }) partner: EventPartnerDto | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) startedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endedAt: string | null;
  @ApiPropertyOptional({ description: 'Активен «Секретарь». Можно опубликовать турнир без расписания.' })
  secretaryEnabled?: boolean;
  @ApiProperty({ type: [StudioTournamentVenueDto] }) venues: StudioTournamentVenueDto[];
  @ApiProperty({ type: [StudioScheduledBoutDto] }) bouts: StudioScheduledBoutDto[];
}
