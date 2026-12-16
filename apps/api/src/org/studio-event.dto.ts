import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { CursorPage } from '../common/api/cursor';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { EventPartnerDto } from '../event/event-partner.dto';

export const EVENT_LEVELS = ['local', 'regional', 'international'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class StudioEventInputDto {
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
}

export class StudioAssistantMessageDto {
  @ApiProperty({ enum: ['user', 'assistant'] }) role: 'user' | 'assistant';
  @ApiProperty() content: string;
}

export const STUDIO_SECTIONS = ['studio', 'events', 'event', 'stream', 'scoreboard', 'secretary'] as const;
export type StudioSection = (typeof STUDIO_SECTIONS)[number];
export const STUDIO_GUIDE_TOPICS = [
  'channels', 'broadcast', 'recording', 'access', 'organization', 'chat',
  'events', 'venues', 'bouts', 'premiere', 'scoreboard', 'secretary',
] as const;
export type StudioGuideTopic = (typeof STUDIO_GUIDE_TOPICS)[number];

export class StudioChatInputDto extends StudioAssistantInputDto {
  @ApiProperty({ description: 'Организация открытого чата для проверки при смене сессии.' })
  @IsString() @Matches(/\S/) @MaxLength(128)
  expectedOrgId: string;

  @ApiProperty({ type: 'integer', minimum: 0 }) @IsInt() @Min(0) @Max(2147483646)
  version: number;

  @ApiProperty({ enum: STUDIO_SECTIONS }) @IsIn(STUDIO_SECTIONS)
  section: StudioSection;
}

export class StudioChatDto {
  @ApiProperty() orgId: string;
  @ApiProperty({ type: 'integer', minimum: 0 }) version: number;
  @ApiProperty({ type: [StudioAssistantMessageDto] }) messages: StudioAssistantMessageDto[];
  @ApiPropertyOptional({ description: 'Выбранный черновик, пока он доступен для редактирования.' })
  eventId?: string;
  @ApiPropertyOptional() title?: string;
  @ApiPropertyOptional({ enum: STUDIO_GUIDE_TOPICS }) topic?: StudioGuideTopic;
  @ApiPropertyOptional({ enum: ['create', 'update', 'reply'] }) action?: 'create' | 'update' | 'reply';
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

export class StudioEventPageDto extends CursorPage(StudioEventSummaryDto) {}

export class StudioTournamentVenueDto extends StudioSavedDto {
  @ApiProperty({ type: 'integer' }) number: number;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, nullable: true }) streamId: string | null;
  @ApiProperty({ type: 'integer', nullable: true }) quad: number | null;
}

export class StudioAthleteDto extends StudioSavedDto {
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
  @ApiPropertyOptional({ description: 'Схватка запущена на ковре без расписания.' }) quickStart?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) redLabel?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) blueLabel?: string | null;
  @ApiProperty({ enum: ['waiting', 'live', 'finished'] }) status: 'waiting' | 'live' | 'finished';
}

export class StudioTournamentDto extends StudioEventSummaryDto {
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
