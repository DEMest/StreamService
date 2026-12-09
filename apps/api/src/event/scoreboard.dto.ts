import { ApiProperty } from '@nestjs/swagger';
import { CursorPage } from '../common/api/cursor';
import type { BoutStatus } from './bout-status';

export class ScoreboardBoutDto {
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

export class ScoreboardPageDto extends CursorPage(ScoreboardBoutDto) {}
