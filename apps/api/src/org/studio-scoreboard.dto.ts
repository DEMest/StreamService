import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, Matches, Max, Min, ValidateIf } from 'class-validator';
import { CursorPage } from '../common/api/cursor';
import { EVENT_ID_PATTERN, EventParamsDto } from '../event/event-feed.dto';
import { EVENT_STATUSES, type EventStatus } from '../event/event-status';
import { SCORE_ACTION_KINDS, ScoreboardBoutDto } from '../event/scoreboard.dto';

const MAX_INT = 2147483647;

export class StudioBoutParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  boutId: string;
}

export class StudioScoreActionDto {
  @ApiProperty({ enum: SCORE_ACTION_KINDS, description: 'Неизвестный тип действия отклоняется.' })
  @IsIn(SCORE_ACTION_KINDS)
  kind: (typeof SCORE_ACTION_KINDS)[number];

  @ApiProperty({ type: 'integer', minimum: 0, maximum: MAX_INT })
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  revision: number;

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

export class StudioEventDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  isPublished: boolean;

  @ApiProperty({ enum: EVENT_STATUSES, enumName: 'EventStatus' })
  status: EventStatus;
}

export class StudioEventsDto extends CursorPage(StudioEventDto) {}

const CLIP_STATUSES = [
  'no_stream', 'offline', 'recording_off', 'ready_to_start',
  'linked', 'processing', 'ready', 'partial', 'no_start', 'unavailable',
] as const;

export class StudioBoutDto extends ScoreboardBoutDto {
  @ApiProperty()
  canUndo: boolean;

  @ApiPropertyOptional({ description: 'В расписании Arena ещё нет обоих участников. Старт и запись итога недоступны.' })
  waitingForArena?: boolean;

  @ApiProperty({
    enum: CLIP_STATUSES,
    description: 'До старта — готовность источника, после — состояние нарезки или причина пропуска на старте. '
      + 'partial — запись до обрыва. Неизвестное значение показывается как неизвестное состояние без блокировки табло.',
  })
  clipStatus: (typeof CLIP_STATUSES)[number];
}

export class StudioVenueDto {
  @ApiPropertyOptional({ enum: ['legacy', 'manual', 'secretary', 'uww'] })
  scoreSource?: string;

  @ApiProperty()
  id: string;

  @ApiProperty({ type: 'integer' })
  number: number;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty({ type: [StudioBoutDto] })
  bouts: StudioBoutDto[];
}

export class StudioScoreboardDto extends StudioEventDto {
  @ApiPropertyOptional()
  secretaryEnabled?: boolean;

  @ApiProperty({ type: [StudioVenueDto] })
  venues: StudioVenueDto[];
}
