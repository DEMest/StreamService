import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, Matches, Max, Min, ValidateIf } from 'class-validator';
import { CursorPage } from '../common/api/cursor';
import { EVENT_ID_PATTERN, EventParamsDto } from '../event/event-feed.dto';
import { EVENT_STATUSES, type EventStatus } from '../event/event-status';
import { ScoreboardBoutDto } from '../event/scoreboard.dto';

const MAX_INT = 2147483647;
const SCORE_ACTIONS = ['start', 'score', 'finish', 'undo'] as const;

export class StudioBoutParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  boutId: string;
}

export class StudioScoreActionDto {
  @ApiProperty({ enum: SCORE_ACTIONS, description: 'Неизвестный тип действия отклоняется.' })
  @IsIn(SCORE_ACTIONS)
  kind: (typeof SCORE_ACTIONS)[number];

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

export class StudioBoutDto extends ScoreboardBoutDto {
  @ApiProperty()
  canUndo: boolean;
}

export class StudioVenueDto {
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
  @ApiProperty({ type: [StudioVenueDto] })
  venues: StudioVenueDto[];
}
