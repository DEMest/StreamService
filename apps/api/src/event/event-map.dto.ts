import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CatalogCalendarDto, CatalogCoverageDto, MARKERS, type Marker } from '../catalog/catalog.dto';
import { SOURCES, type Source } from '../catalog/catalog-source';
import { EVENT_STATUSES, type EventStatus } from './event-status';

const coordinate = '-?\\d+(?:\\.\\d+)?';
const boundsPattern = new RegExp(`^${coordinate}(?:,${coordinate}){3}$`);

export class EventMapQueryDto extends CatalogCalendarDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @ApiProperty({ description: 'Границы карты west,south,east,north в градусах.', example: '70,49,92,58' })
  @IsString() @MaxLength(100) @Matches(boundsPattern)
  bbox: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 22 })
  @Transform(({ value }) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN)
  @IsInt() @Min(0) @Max(22)
  zoom: number;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  sport?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional() @IsString() @MaxLength(32)
  regionCode?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1900, maximum: 2100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2100)
  birthYearFrom?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 1900, maximum: 2100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2100)
  birthYearTo?: number;

  @ApiPropertyOptional({ enum: EVENT_STATUSES })
  @IsOptional() @IsIn(EVENT_STATUSES)
  state?: EventStatus;
}

export class EventMapCoordinatesDto {
  @ApiProperty() lat: number;
  @ApiProperty() lng: number;
  @ApiPropertyOptional() city?: string;
  @ApiPropertyOptional({ description: 'Точка обозначает город без точного адреса площадки.' }) cityLevel?: boolean;
}

export class EventMapPointDto extends EventMapCoordinatesDto {
  @ApiPropertyOptional({ enum: SOURCES }) source?: Source;
  @ApiPropertyOptional({ format: 'date' }) startsOn?: string;
  @ApiPropertyOptional({ type: [String] }) ageGroups?: string[];
  @ApiPropertyOptional({ type: [String] }) disciplines?: string[];
  @ApiPropertyOptional({ enum: MARKERS }) marker?: Marker;
  @ApiPropertyOptional() calendarNow?: boolean;
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty() level: string;
  @ApiProperty({ enum: EVENT_STATUSES }) status: EventStatus;
}

export class EventMapClusterDto extends EventMapCoordinatesDto {
  @ApiPropertyOptional({ description: 'Первый турнир по приоритету, если вся группа находится в одной точке.' })
  firstEventId?: string;
  @ApiPropertyOptional({ enum: MARKERS }) marker?: Marker;
  @ApiPropertyOptional({ type: 'integer' }) broadcasting?: number;
  @ApiPropertyOptional({ type: 'integer', description: 'Включая турниры с эфиром.' }) live?: number;
  @ApiPropertyOptional({ type: 'integer' }) calendarNow?: number;
  @ApiProperty({ type: 'integer', minimum: 2 }) count: number;
}

export class EventMapDto {
  @ApiPropertyOptional({ type: CatalogCoverageDto }) coverage?: CatalogCoverageDto;
  @ApiProperty({ type: [EventMapPointDto] }) points: EventMapPointDto[];
  @ApiProperty({ type: [EventMapClusterDto] }) clusters: EventMapClusterDto[];
  @ApiProperty({ description: 'В области слишком много турниров. Приблизьте карту или сузьте фильтры.' })
  truncated: boolean;
}
