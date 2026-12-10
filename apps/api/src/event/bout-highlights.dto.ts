import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, Matches, ValidateIf } from 'class-validator';
import { EVENT_ID_PATTERN } from './event-feed.dto';

export const MAX_BOUT_HIGHLIGHTS = 6;

export class BoutHighlightDto {
  @ApiProperty({ description: 'ID действия табло.' })
  actionId: string;

  @ApiProperty({ type: 'integer', minimum: 1 })
  points: number;

  @ApiProperty({ enum: ['red', 'blue'] })
  corner: 'red' | 'blue';

  @ApiProperty({ type: String, format: 'date-time', description: 'Начало фрагмента по часам табло, в границах записи схватки.' })
  startsAt: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Конец фрагмента по часам табло, в границах записи схватки.' })
  endsAt: string;
}

export class PublicBoutHighlightsDto {
  @ApiProperty({ description: 'У карточки есть готовая публичная запись. Если список пуст, воспроизводится запись целиком.' })
  recordingAvailable: boolean;

  @ApiProperty({ type: [BoutHighlightDto], maxItems: MAX_BOUT_HIGHLIGHTS })
  highlights: BoutHighlightDto[];
}

export class StudioBoutHighlightSelectionDto {
  @ApiProperty({
    type: [String], nullable: true, maxItems: MAX_BOUT_HIGHLIGHTS, uniqueItems: true,
    description: 'ID действий в выбранном порядке. null включает автоматическую подборку, [] скрывает все моменты.',
  })
  @ValidateIf((_, value) => value !== null)
  @IsArray() @ArrayMaxSize(MAX_BOUT_HIGHLIGHTS) @ArrayUnique() @Matches(EVENT_ID_PATTERN, { each: true })
  actionIds: string[] | null;
}

export class StudioBoutHighlightsDto extends StudioBoutHighlightSelectionDto {
  @ApiProperty({ type: [BoutHighlightDto] })
  candidates: BoutHighlightDto[];

  @ApiProperty({ type: [BoutHighlightDto], maxItems: MAX_BOUT_HIGHLIGHTS })
  highlights: BoutHighlightDto[];
}
