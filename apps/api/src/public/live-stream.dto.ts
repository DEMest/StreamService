import { ApiProperty } from '@nestjs/swagger';
import { CursorPage } from '../common/api/cursor';

export class LiveStreamDto {
  @ApiProperty()
  orgSlug: string;

  @ApiProperty()
  orgName: string;

  @ApiProperty({ description: 'У старых трансляций может быть пустой строкой.' })
  streamSlug: string;

  @ApiProperty()
  streamName: string;

  @ApiProperty({ type: String, nullable: true, description: 'Адрес кадра эфира. Без slug кадр недоступен.' })
  thumbnailUrl: string | null;
}

export class LiveStreamPageDto extends CursorPage(LiveStreamDto) {}
