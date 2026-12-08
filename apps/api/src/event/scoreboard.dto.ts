import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { CursorPage } from '../common/api/cursor';
import type { BoutStatus } from './bout-status';

export const EVENT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export class ScoreboardParamsDto {
  @ApiProperty({ maxLength: 128, pattern: EVENT_ID_PATTERN.source })
  @IsString()
  @Matches(EVENT_ID_PATTERN)
  eventId: string;
}

export class ScoreboardBoutDto {
  @ApiProperty()
  id: string;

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

  @ApiProperty({ enum: ['waiting', 'live', 'finished'], enumName: 'BoutStatus' })
  status: BoutStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt: string | null;
}

export class ScoreboardPageDto extends CursorPage(ScoreboardBoutDto) {}
