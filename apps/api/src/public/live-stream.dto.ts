import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CursorPage } from '../common/api/cursor';

export class LiveTournamentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;
}

export class LiveStreamDto {
  @ApiProperty()
  orgSlug: string;

  @ApiProperty()
  orgName: string;

  @ApiProperty({ description: 'У старых трансляций может быть пустой строкой.' })
  streamSlug: string;

  @ApiProperty()
  streamName: string;

  @ApiPropertyOptional({ type: [LiveTournamentDto], description: 'Публичные турниры в эфире на этом канале.' })
  tournaments?: LiveTournamentDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Адрес кадра эфира. Без slug кадр недоступен.' })
  thumbnailUrl: string | null;
}

export class LiveStreamPageDto extends CursorPage(LiveStreamDto) {}
