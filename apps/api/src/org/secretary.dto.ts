import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CursorPage, CursorQueryDto } from '../common/api/cursor';
import { EVENT_ID_PATTERN, EventVenueParamsDto } from '../event/event-feed.dto';
import { BOUT_CORNERS, ScoreboardBoutDto, VICTORY_METHODS } from '../event/scoreboard.dto';
import { SecretaryAssignedVenueDto } from './secretary-access.dto';
import { StudioEventDto } from './studio-scoreboard.dto';

const MAX_INT = 2147483647;
const SINGLE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u;
const ACTIONS = ['start', 'score', 'warning', 'leader', 'undo', 'finish', 'correct'] as const;

export class SecretaryBoutParamsDto extends EventVenueParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  boutId: string;
}

class SecretaryCommandDto {
  @ApiProperty({ format: 'uuid', description: 'При повторной доставке команды ID остаётся прежним.' })
  @IsUUID()
  commandId: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: MAX_INT })
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  assignmentVersion: number;
}

export class SecretaryQuickStartDto extends SecretaryCommandDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  @Matches(SINGLE_LINE)
  redLabel?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  @Matches(SINGLE_LINE)
  blueLabel?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  @Matches(SINGLE_LINE)
  weightClass?: string;
}

class SecretaryRevisionDto extends SecretaryCommandDto {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: MAX_INT })
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  revision: number;
}

export class SecretaryParticipantsDto extends SecretaryRevisionDto {
  @ApiProperty({ maxLength: 100, description: 'Пустая строка убирает подпись красного угла.' })
  @IsString()
  @MaxLength(100)
  @Matches(SINGLE_LINE)
  redLabel: string;

  @ApiProperty({ maxLength: 100, description: 'Пустая строка убирает подпись синего угла.' })
  @IsString()
  @MaxLength(100)
  @Matches(SINGLE_LINE)
  blueLabel: string;
}

export class SecretaryActionDto extends SecretaryRevisionDto {
  @ApiProperty({ enum: ACTIONS })
  @IsIn(ACTIONS)
  kind: (typeof ACTIONS)[number];

  @ApiPropertyOptional({ enum: BOUT_CORNERS })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(BOUT_CORNERS)
  corner?: (typeof BOUT_CORNERS)[number];

  @ApiPropertyOptional({ type: 'integer', minimum: -1, maximum: 5 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(-1)
  @Max(5)
  points?: number;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Для начисления — action, passivity, sanction или challenge. Для исправления или лидера — основание решения.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ enum: VICTORY_METHODS })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(VICTORY_METHODS)
  method?: (typeof VICTORY_METHODS)[number];

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  confirmThird?: boolean;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: MAX_INT })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  redScore?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, maximum: MAX_INT })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  blueScore?: number;
}

export class SecretaryBoutDto extends ScoreboardBoutDto {
  @ApiPropertyOptional({ description: 'Подписи углов можно уточнить без изменения счёта.' })
  quickStart?: boolean;

  @ApiProperty({ type: 'integer', nullable: true })
  sequence: number | null;

  @ApiProperty({ type: String, nullable: true })
  weightClass: string | null;

  @ApiProperty()
  canUndo: boolean;

  @ApiProperty({ type: String, nullable: true })
  undoLabel: string | null;
}

export class SecretaryVenueDto extends SecretaryAssignedVenueDto {
  @ApiPropertyOptional({ enum: ['legacy', 'manual', 'secretary', 'uww'] })
  scoreSource?: string;

  @ApiProperty()
  canWrite: boolean;

  @ApiProperty({ type: 'integer' })
  assignmentVersion: number;

  @ApiProperty({ enum: ['live', 'offline', 'none'] })
  video: 'live' | 'offline' | 'none';

  @ApiProperty({ type: [SecretaryBoutDto] })
  bouts: SecretaryBoutDto[];
}

export class SecretaryBoardDto extends StudioEventDto {
  @ApiProperty()
  organizer: boolean;

  @ApiProperty({ description: 'Разрешено менять профиль пульта, приглашать и переназначать секретарей.' })
  canAssignSecretaries: boolean;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ type: [Number] })
  points: number[];

  @ApiProperty({ type: 'integer' })
  technicalDifference: number;

  @ApiProperty({ type: [SecretaryVenueDto] })
  venues: SecretaryVenueDto[];
}

export class SecretaryHistoryQueryDto extends CursorQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  commandId?: string;
}

export class SecretaryHistoryItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: 'integer' })
  revision: number;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  commandId: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ type: 'integer' })
  redScore: number;

  @ApiProperty({ type: 'integer' })
  blueScore: number;
}

export class SecretaryHistoryDto extends CursorPage(SecretaryHistoryItemDto) {}
