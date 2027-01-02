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

export const BOUT_CORNERS = ['red', 'blue'] as const;
export const VICTORY_METHODS = ['points', 'technical', 'fall', 'walkover', 'warnings'] as const;

export class BoutResultDto {
  @ApiProperty()
  id: string;

  @ApiPropertyOptional()
  venueId?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, description: 'Версия счёта и статуса этой схватки.' })
  revision?: number;

  @ApiProperty({ type: 'integer' })
  redScore: number;

  @ApiProperty({ type: 'integer' })
  blueScore: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0 })
  redWarnings?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0 })
  blueWarnings?: number;

  @ApiPropertyOptional({
    enum: BOUT_CORNERS, nullable: true, description: 'Угол с преимуществом, в том числе при равенстве баллов.',
  })
  leader?: (typeof BOUT_CORNERS)[number] | null;

  @ApiPropertyOptional({ enum: BOUT_CORNERS, nullable: true })
  winner?: (typeof BOUT_CORNERS)[number] | null;

  @ApiPropertyOptional({
    enum: VICTORY_METHODS, nullable: true, description: 'При walkover показывать неявку и победителя без счёта.',
  })
  victoryMethod?: (typeof VICTORY_METHODS)[number] | null;
}

export class ScoreboardBoutDto extends BoutResultDto {
  @ApiPropertyOptional({ type: BoutClockDto })
  clock?: BoutClockDto;

  @ApiProperty({ required: true })
  revision: number;

  @ApiProperty({ type: 'integer' })
  venueNumber: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  redAthleteId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  blueAthleteId?: string | null;

  @ApiProperty({
    type: String, nullable: true, description: 'Фамилия спортсмена или подпись красного угла быстрой схватки.',
  })
  redLastName: string | null;

  @ApiProperty({
    type: String, nullable: true, description: 'Фамилия спортсмена или подпись синего угла быстрой схватки.',
  })
  blueLastName: string | null;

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
