import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { EVENT_ID_PATTERN, EventParamsDto } from '../event/event-feed.dto';
import { StudioAssistantInputDto, StudioAssistantMessageDto, StudioAssistantStatusDto } from '../org/studio-event.dto';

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

export class StudioChatSessionParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN) id: string;
}

export class ExecutorChatsParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN) executorId: string;
}

export class ExecutorChatParamsDto extends ExecutorChatsParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN) id: string;
}

export class ExecutorChatStatusDto extends PickType(StudioAssistantStatusDto, [
  'enabled', 'validUntil', 'answerLimit', 'answersRemaining',
] as const) {
  @ApiProperty() accountId: string;
  @ApiProperty() executorId: string;
  @ApiProperty() orgId: string;
  @ApiProperty() eventId: string;
  @ApiProperty() title: string;
  @ApiProperty() editable: boolean;
}

class StudioChatOrgDto {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(128)
  expectedOrgId: string;
}

export class CreateStudioChatSessionDto extends StudioChatOrgDto {
  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined) @Matches(EVENT_ID_PATTERN)
  eventId?: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined) @Matches(EVENT_ID_PATTERN)
  streamId?: string;
}

export class DeleteStudioChatSessionQueryDto extends StudioChatOrgDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  @Transform(({ value }) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN)
  @IsInt() @Min(0) @Max(2147483647)
  version: number;
}

class StudioChatContextDto {
  @ApiPropertyOptional({ description: 'Выбранный черновик организации или закреплённый турнир исполнителя.' })
  eventId?: string;
  @ApiPropertyOptional() title?: string;
  @ApiPropertyOptional() streamId?: string;
  @ApiPropertyOptional() streamName?: string;
}

export class StudioChatSessionDto extends StudioChatContextDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: 'integer', minimum: 0 }) version: number;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
}

export class StudioChatDto extends StudioChatContextDto {
  @ApiProperty() orgId: string;
  @ApiPropertyOptional() sessionId?: string;
  @ApiProperty({ type: 'integer', minimum: 0 }) version: number;
  @ApiProperty({ type: [StudioAssistantMessageDto] }) messages: StudioAssistantMessageDto[];
  @ApiPropertyOptional({ description: 'В последней реплике есть расписание для подтверждения.' })
  canConfirmBouts?: boolean;
  @ApiPropertyOptional({ enum: STUDIO_GUIDE_TOPICS }) topic?: StudioGuideTopic;
  @ApiPropertyOptional({ enum: ['create', 'update', 'reply'] }) action?: 'create' | 'update' | 'reply';
}
