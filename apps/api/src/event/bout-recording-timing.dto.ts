import { ApiProperty } from '@nestjs/swagger';
import { TimingDto, VenueOverlayDto } from '../bridge/bridge.dto';

export class BoutRecordingTimingDto {
  @ApiProperty({ description: 'Время начала видео в миллисекундах Unix, включая запас до старта.' })
  videoStartMs: number;

  @ApiProperty({ type: VenueOverlayDto })
  settings: VenueOverlayDto;

  @ApiProperty({ type: [TimingDto], description: 'Снимки табло этой схватки в порядке показа.' })
  points: TimingDto[];
}
