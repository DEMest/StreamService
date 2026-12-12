import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CursorPage } from '../common/api/cursor';
import type { BoutStatus } from './bout-status';

export class BoutClockDto {
  @ApiProperty({ type: 'integer' })
  period: number;

  @ApiProperty({ type: 'integer' })
  durationSeconds: number;

  @ApiProperty({ type: 'integer' })
  remainingMs: number;

  @ApiProperty()
  running: boolean;
}

export class ScoreboardBoutDto {
  @ApiPropertyOptional({ type: BoutClockDto })
  clock?: BoutClockDto;

  @ApiProperty()
  id: string;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'Версия счёта и статуса этой схватки.' })
  revision: number;

  @ApiProperty({ type: 'integer' })
  venueNumber: number;

  @ApiProperty({ type: String, nullable: true })
  redLastName: string | null;

  @ApiProperty({ type: String, nullable: true })
  blueLastName: string | null;

  @ApiProperty({ type: 'integer' })
  redScore: number;

  @ApiProperty({ type: 'integer' })
  blueScore: number;

  @ApiProperty({
    enum: ['waiting', 'live', 'finished'], enumName: 'BoutStatus',
    description: 'Неизвестное значение показывается как waiting.',
  })
  status: BoutStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt: string | null;
}

export const SCORE_ACTION_KINDS = ['start', 'score', 'finish', 'undo'] as const;

export class BoutRecentActionDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  revision: number;

  @ApiProperty({ enum: SCORE_ACTION_KINDS })
  kind: (typeof SCORE_ACTION_KINDS)[number];

  @ApiProperty({ type: 'integer' })
  redScore: number;

  @ApiProperty({ type: 'integer' })
  blueScore: number;
}

export class PublicScoreboardBoutDto extends ScoreboardBoutDto {
  @ApiProperty({ type: [BoutRecentActionDto], description: 'До трёх действий, от последнего к первому.' })
  recentActions: BoutRecentActionDto[];
}

export class ScoreboardPageDto extends CursorPage(PublicScoreboardBoutDto) {}
