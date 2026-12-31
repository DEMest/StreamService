import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsString, Matches,
  Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { BOUT_CORNERS, VICTORY_METHODS } from '../event/scoreboard.dto';
import { EventVenueParamsDto } from '../event/event-feed.dto';

export const sources = ['legacy', 'manual', 'secretary', 'uww'] as const;
const optional = () => ValidateIf((_, value) => value !== undefined);
function integer(maximum: number, opt = false) {
  return applyDecorators(ApiProperty({ type: 'integer', minimum: 0, maximum, required: !opt }),
    ...(opt ? [optional()] : []), IsInt(), Min(0), Max(maximum));
}
function text(max = 160, opt = true) {
  return applyDecorators(ApiProperty({ type: String, maxLength: max, required: !opt }),
    ...(opt ? [optional()] : []), IsString(), MaxLength(max), Matches(/^[^\x00-\x1f]+$/u));
}
function id() {
  return applyDecorators(ApiProperty({ type: String }), Matches(/^[a-zA-Z0-9_-]{1,128}$/));
}
function nested(type: () => new () => object, max?: number) {
  return applyDecorators(ApiPropertyOptional({ type: type(), isArray: !!max }), optional(),
    ...(max ? [IsArray(), ArrayMaxSize(max), IsObject({ each: true })] : [IsObject()]),
    Type(type), ValidateNested({ each: !!max }));
}
function flag() {
  return applyDecorators(ApiPropertyOptional({ type: Boolean }), optional(), IsBoolean());
}
function serviceClock() {
  return applyDecorators(text(12), Matches(/^(?:\d{1,2}:[0-5]\d|\d{1,3})$/));
}

export class BridgeCodeDto {
  @ApiProperty() code: string;
  @ApiProperty() expiresAt: number;
}
export class PairDto {
  @ApiProperty() @Matches(/^[0-9A-F]{12}$/) code: string;
}
export class PairedDto {
  @ApiProperty() token: string;
}
export class BridgeSessionDto {
  @ApiProperty() sessionId: string;
}
export class BridgeSavedDto {
  @ApiProperty() ok: boolean;
}
export class SelectArenaDto {
  @id() arenaEventId: string;
}

const positions = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
const color = () => applyDecorators(ApiProperty({ type: String, pattern: '^#[A-Fa-f0-9]{6}$' }), Matches(/^#[A-Fa-f0-9]{6}$/));

export class OverlayStyleDto {
  @ApiProperty({ enum: positions }) @IsIn(positions) position: typeof positions[number];
  @ApiProperty({ type: 'integer', minimum: 75, maximum: 125 }) @IsInt() @Min(75) @Max(125) scale: number;
  @color() redColor: string;
  @color() blueColor: string;
  @color() panelColor: string;
  @ApiProperty({ maxLength: 32 }) @IsString() @MaxLength(32) @Matches(/^[^\x00-\x1f<>]*$/u) caption: string;
  @text(512) templateUrl?: string;
}

export class OverlayImageParamsDto extends EventVenueParamsDto {
  @ApiProperty({ enum: ['logo', 'background'] }) @IsIn(['logo', 'background']) slot: 'logo' | 'background';
}

export class OverlayFilesDto {
  @text(4096, false) settings: string;
  @ApiPropertyOptional({ type: 'string', format: 'binary' }) logo?: unknown;
  @ApiPropertyOptional({ type: 'string', format: 'binary' }) background?: unknown;
}

export class OverlayDto {
  @ApiProperty() overlay: boolean;
  @ApiProperty() delayMs: number;
  @ApiProperty({ type: OverlayStyleDto, nullable: true }) overlayStyle: OverlayStyleDto | null;
  @ApiPropertyOptional() logoUrl?: string;
  @ApiPropertyOptional() backgroundUrl?: string;
}

export class VenueOverlayDto extends OverlayDto {
  @ApiProperty() venueId: string;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty() assignmentVersion: number;
}

export class MappingDto {
  @id() venueId: string;
  @integer(2147483647) assignmentVersion: number;
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_, value) => value !== null) @Matches(/^[a-zA-Z0-9_-]{1,128}$/) matId: string | null;
  @ApiProperty({ enum: sources }) @IsIn(sources) source: typeof sources[number];
  @integer(90000) delayMs: number;
  @ApiProperty() @IsBoolean() overlay: boolean;
  @ApiPropertyOptional({ type: OverlayStyleDto, nullable: true })
  @ValidateIf((_, value) => value != null) @IsObject() @Type(() => OverlayStyleDto) @ValidateNested()
  overlayStyle?: OverlayStyleDto | null;
  @flag() removeLogo?: boolean;
  @flag() removeBackground?: boolean;
}

export class ArenaItemDto {
  @id() id: string;
  @text(240, false) name: string;
}
export class FighterDto {
  @ApiPropertyOptional() @optional() @Matches(/^[a-zA-Z0-9_-]{1,128}$/) id?: string;
  @text(100, false) @Matches(/\p{L}/u) lastName: string;
  @ApiProperty() @IsString() @MaxLength(100) @Matches(/^[^\x00-\x1f]*$/u) firstName: string;
  @ApiPropertyOptional() @optional() @Matches(/^[a-zA-Z]{2,3}$/) countryCode?: string;
  @integer(2100, true) birthYear?: number;
  @text() school?: string;
}
export class ArenaResultDto {
  @integer(999) redScore: number;
  @integer(999) blueScore: number;
  @ApiProperty({ enum: BOUT_CORNERS }) @IsIn(BOUT_CORNERS) winner: 'red' | 'blue';
  @ApiPropertyOptional({ enum: VICTORY_METHODS }) @optional() @IsIn(VICTORY_METHODS) victoryMethod?: string;
}
export class FightDto {
  @id() id: string;
  @id() matId: string;
  @integer(10000000) number: number;
  @integer(10000000) sequence: number;
  @text() weightClass?: string;
  @text() stage?: string;
  @text() discipline?: string;
  @text() ageGroup?: string;
  @ApiPropertyOptional() @optional() @IsISO8601({ strict: true }) @Matches(/(Z|[+-]\d\d:\d\d)$/) scheduledAt?: string;
  @nested(() => FighterDto) red?: FighterDto;
  @nested(() => FighterDto) blue?: FighterDto;
  @nested(() => ArenaResultDto) result?: ArenaResultDto;
}
export class OfficialClockDto {
  @integer(86400000) remainingMs: number;
  @ApiProperty() @IsBoolean() running: boolean;
  @ApiProperty({ enum: ['countdown', 'countup'] }) @IsIn(['countdown', 'countup']) mode: 'countdown' | 'countup';
}
export class BoardDto {
  @integer(999) redScore: number;
  @integer(999) blueScore: number;
  @integer(99) redWarnings: number;
  @integer(99) blueWarnings: number;
  @ApiPropertyOptional({ enum: BOUT_CORNERS }) @optional() @IsIn(BOUT_CORNERS) advantage?: 'red' | 'blue';
  @ApiPropertyOptional({ enum: BOUT_CORNERS }) @optional() @IsIn(BOUT_CORNERS) winner?: 'red' | 'blue';
  @ApiPropertyOptional({ enum: VICTORY_METHODS }) @optional() @IsIn(VICTORY_METHODS) victoryMethod?: string;
  @integer(99, true) period?: number;
  @nested(() => OfficialClockDto) clock?: OfficialClockDto;
  @flag() break?: boolean;
  @flag() overtime?: boolean;
  @serviceClock() redActivity?: string;
  @serviceClock() blueActivity?: string;
  @serviceClock() redInjury?: string;
  @serviceClock() blueInjury?: string;
  @flag() redChallenge?: boolean;
  @flag() blueChallenge?: boolean;
}
export class MatStateDto extends BoardDto {
  @flag() corrected?: boolean;
  @id() matId: string;
  @id() fightId: string;
  @integer(2147483647) assignmentVersion: number;
  @integer(Number.MAX_SAFE_INTEGER) capturedAt: number;
}
export class SyncDto {
  @id() sessionId: string;
  @integer(Number.MAX_SAFE_INTEGER) sequence: number;
  @ApiProperty() @IsBoolean() arenaOnline: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) @ValidateIf((_, value) => value != null)
  @Matches(/^[a-zA-Z0-9_-]{1,128}$/) arenaEventId?: string | null;
  @nested(() => ArenaItemDto, 250) events?: ArenaItemDto[];
  @nested(() => ArenaItemDto, 64) mats?: ArenaItemDto[];
  @nested(() => FightDto, 50) @ArrayUnique(f => f?.id) fights?: FightDto[];
  @nested(() => MatStateDto, 64) @ArrayUnique(s => s?.matId) states?: MatStateDto[];
}
export class TimingDto extends BoardDto {
  @ApiProperty() venueId: string;
  @ApiProperty() venueNumber: number;
  @ApiProperty({ type: String, nullable: true }) boutId: string | null;
  @ApiProperty() at: number;
  @ApiProperty() delayMs: number;
  @ApiProperty() overlay: boolean;
  @ApiPropertyOptional() redLastName?: string;
  @ApiPropertyOptional() blueLastName?: string;
  @ApiPropertyOptional() redCountry?: string;
  @ApiPropertyOptional() blueCountry?: string;
  @ApiPropertyOptional() number?: number;
  @ApiPropertyOptional() weightClass?: string;
  @ApiPropertyOptional() discipline?: string;
  @ApiPropertyOptional() stage?: string;
}
export class PreviewDto extends BoardDto {
  @ApiProperty() at: number;
  @ApiProperty() fightId: string;
  @ApiPropertyOptional() number?: number;
  @ApiPropertyOptional() redLastName?: string;
  @ApiPropertyOptional() blueLastName?: string;
}
export class BridgeVenueDto {
  @ApiProperty() id: string;
  @ApiProperty() number: number;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, nullable: true }) matId: string | null;
  @ApiProperty({ enum: sources }) source: string;
  @ApiProperty() assignmentVersion: number;
}
export class StudioBridgeVenueDto extends BridgeVenueDto {
  @ApiProperty() delayMs: number;
  @ApiProperty() overlay: boolean;
  @ApiProperty({ type: OverlayStyleDto, nullable: true }) overlayStyle: OverlayStyleDto | null;
  @ApiPropertyOptional() logoUrl?: string;
  @ApiPropertyOptional() backgroundUrl?: string;
  @ApiPropertyOptional() preview?: PreviewDto;
  @ApiPropertyOptional() error?: string;
}
export class SyncResponseDto {
  @ApiProperty() eventId: string;
  @ApiProperty() title: string;
  @ApiProperty() serverTime: number;
  @ApiProperty({ type: String, nullable: true }) arenaEventId: string | null;
  @ApiProperty() importVersion: number;
  @ApiProperty({ type: [BridgeVenueDto] }) venues: BridgeVenueDto[];
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } }) errors: Record<string, string>;
}
export class BridgeStatusDto {
  @ApiPropertyOptional({ description: 'Подключение и данные Bridge недоступны до оплаты табло.' })
  subscriptionRequired?: boolean;
  @ApiPropertyOptional({ description: 'Можно отозвать прежний доступ и вернуться к ручному вводу.' })
  canRevoke?: boolean;
  @ApiProperty() paired: boolean;
  @ApiProperty({ type: Number, nullable: true }) lastSeen: number | null;
  @ApiProperty() arenaOnline: boolean;
  @ApiProperty({ type: [ArenaItemDto] }) events: ArenaItemDto[];
  @ApiProperty({ type: String, nullable: true }) arenaEventId: string | null;
  @ApiProperty({ type: [ArenaItemDto] }) mats: ArenaItemDto[];
  @ApiProperty() importVersion: number;
  @ApiProperty() imported: number;
  @ApiProperty({ type: [StudioBridgeVenueDto] }) venues: StudioBridgeVenueDto[];
}
