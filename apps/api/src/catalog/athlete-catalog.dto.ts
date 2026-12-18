import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CursorPage, CursorQueryDto } from '../common/api/cursor';
import { AthleteBoutPageDto, EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { CATALOG_ATHLETE_ID } from './catalog-source';
import { CatalogCoverageDto, CatalogFilterDto, CatalogMatchDto } from './catalog.dto';

export class AthleteCatalogQueryDto extends IntersectionType(CursorQueryDto, CatalogFilterDto) {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  sport?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  weightClass?: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source, description: 'Участники опубликованного турнира Liga Live.' })
  @IsOptional() @Matches(EVENT_ID_PATTERN)
  eventId?: string;
}

export class AthleteCatalogParamsDto {
  @ApiProperty({ pattern: CATALOG_ATHLETE_ID.source })
  @Matches(CATALOG_ATHLETE_ID)
  athleteId: string;
}

const boutSections = ['schedule', 'recordings'] as const;

export class GlobalAthleteQueryDto extends CursorQueryDto {
  @ApiPropertyOptional({ enum: boutSections, description: 'Фильтр локальных схваток до пагинации.' })
  @IsOptional() @IsIn(boutSections)
  section?: typeof boutSections[number];
}

export class AthleteCardDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['local', 'uww'] }) source: 'local' | 'uww';
  @ApiPropertyOptional() externalRef?: string;
  @ApiProperty() firstName: string;
  @ApiProperty() lastName: string;
  @ApiPropertyOptional() country?: string;
  @ApiPropertyOptional() countryCode?: string;
  @ApiPropertyOptional() school?: string;
  @ApiPropertyOptional() photoUrl?: string;
  @ApiPropertyOptional({ type: 'integer' }) rank?: number;
  @ApiProperty({ type: [String] }) sports: string[];
  @ApiProperty({ type: [String] }) disciplines: string[];
  @ApiProperty({ type: [String] }) ageGroups: string[];
  @ApiProperty({ type: [String] }) weightClasses: string[];
  @ApiProperty() hasRecordings: boolean;
}

export class AthleteCatalogPageDto extends CursorPage(AthleteCardDto) {
  @ApiProperty({ type: CatalogCoverageDto }) coverage: CatalogCoverageDto;
}

export class CatalogAppearanceDto {
  @ApiPropertyOptional() eventId?: string;
  @ApiProperty() title: string;
  @ApiProperty({ format: 'date' }) startsOn: string;
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional() place?: number;
  @ApiProperty({ type: [CatalogMatchDto] }) matches: CatalogMatchDto[];
}

export class CatalogRecordDto {
  @ApiProperty({ type: 'integer' }) wins: number;
  @ApiProperty({ type: 'integer' }) losses: number;
}

export class GlobalAthleteProfileDto {
  @ApiProperty({ type: AthleteCardDto }) athlete: AthleteCardDto;
  @ApiProperty({ type: AthleteBoutPageDto }) bouts: AthleteBoutPageDto;
  @ApiProperty({ type: [CatalogAppearanceDto] }) appearances: CatalogAppearanceDto[];
  @ApiPropertyOptional({ type: CatalogRecordDto }) localRecord?: CatalogRecordDto;
  @ApiPropertyOptional({ type: CatalogRecordDto }) internationalRecord?: CatalogRecordDto;
  @ApiPropertyOptional() officialUrl?: string;
  @ApiProperty({ type: CatalogCoverageDto }) coverage: CatalogCoverageDto;
}
