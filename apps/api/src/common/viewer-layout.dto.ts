import { ApiProperty } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsObject, Matches, ValidateNested } from 'class-validator';

const presets = ['grid', 'lead', 'row', 'stack'] as const;
const panels = ['right', 'left', 'above', 'below'] as const;
const scores = ['below', 'above', 'overlayTop', 'overlayBottom', 'hidden'] as const;
const id = /^[A-Za-z0-9_-]{1,128}$/;

export class OverviewLayoutDto {
  @ApiProperty({ enum: presets }) @IsIn(presets)
  preset: (typeof presets)[number];

  @ApiProperty({ type: [String], maxItems: 500, description: 'Порядок публичных потоков по ID.' })
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @Matches(id, { each: true })
  order: string[];
}

export class VenueLayoutDto {
  @ApiProperty({ pattern: id.source }) @Matches(id)
  id: string;

  @ApiProperty({ enum: scores }) @IsIn(scores)
  score: (typeof scores)[number];
}

export class MultiviewLayoutDto {
  @ApiProperty({ enum: presets }) @IsIn(presets)
  preset: (typeof presets)[number];

  @ApiProperty({ enum: panels }) @IsIn(panels)
  panel: (typeof panels)[number];

  @ApiProperty({ type: [VenueLayoutDto], maxItems: 500 })
  @IsArray() @ArrayMaxSize(500) @ArrayUnique((tile: VenueLayoutDto) => tile?.id)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => VenueLayoutDto)
  tiles: VenueLayoutDto[];
}

// Удаление ковра не должно оставлять его ID в публичном ответе.
export function multiviewLayout(value: Prisma.JsonValue, venues: { id: string }[]): MultiviewLayoutDto | undefined {
  if (!value) return undefined;
  const { preset, panel, tiles } = value as unknown as MultiviewLayoutDto;
  const ids = new Set(venues.map(v => v.id));
  return { preset, panel, tiles: tiles.filter(tile => ids.has(tile.id)) };
}
