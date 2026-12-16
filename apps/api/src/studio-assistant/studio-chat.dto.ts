import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { StudioAssistantInputDto, StudioAssistantMessageDto } from '../org/studio-event.dto';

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
