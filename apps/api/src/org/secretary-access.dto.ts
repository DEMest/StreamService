import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min,
  MinLength, ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { EVENT_ID_PATTERN, EventParamsDto } from '../event/event-feed.dto';

export class SecretaryInvitationParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  id: string;
}

export class SecretaryAccountParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  accountId: string;
}

export class SecretaryProfileInputDto {
  @ApiProperty({ type: String, nullable: true, description: 'greco-roman-v1 или null для возврата к базовому вводу.' })
  @IsIn(['greco-roman-v1', null])
  profile: 'greco-roman-v1' | null;
}

export class SecretaryPasswordDto {
  @ApiProperty({ format: 'password', writeOnly: true })
  @IsString()
  @MinLength(1)
  password: string;
}

export class SecretaryInvitationTargetsDto extends SecretaryPasswordDto {
  @ApiProperty({ type: [String], minItems: 1, uniqueItems: true })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @Matches(EVENT_ID_PATTERN, { each: true })
  venueIds: string[];

  @ApiPropertyOptional({ type: [Number], description: 'Версии выбранных ковров в порядке venueIds.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(2147483647, { each: true })
  assignmentVersions?: number[];
}

export class SecretaryInvitationInputDto extends SecretaryInvitationTargetsDto {
  @ApiPropertyOptional({ format: 'email', maxLength: 254 })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsEmail({ allow_utf8_local_part: false })
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: 'Публичный номер личного аккаунта вместо почты.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  publicId?: string;

  @ApiPropertyOptional({ description: 'Добавить в письмо инструкцию по регистрации получателя.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  createAccount?: boolean;
}

export class SecretaryInboxParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  id: string;
}

export class SecretaryReplacementDto {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 2147483647 })
  @IsInt() @Min(0) @Max(2147483647)
  assignmentVersion: number;
}

export class SecretaryInvitationLinkDto {
  @ApiProperty({ format: 'uri' }) link: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
}

export class SecretaryPreviewDto {
  @ApiProperty() orgName: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) publicId: string | null;
}

export class SecretaryInboxItemDto extends SecretaryPreviewDto {
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty({ type: [Number] }) venueNumbers: number[];
  @ApiProperty() awaitingApproval: boolean;
}

export class SecretaryInboxDto {
  @ApiProperty({ type: [SecretaryInboxItemDto] })
  items: SecretaryInboxItemDto[];
}

export class SecretaryRequestDto extends SecretaryInboxItemDto {
  @ApiProperty() eventId: string;
}

export class SecretaryRequestsDto {
  @ApiProperty({ type: [SecretaryRequestDto] })
  items: SecretaryRequestDto[];
}

export class SecretaryTransferInputDto {
  @ApiProperty({
    type: String, nullable: true, description: 'Подтверждённый секретарь турнира или null для возврата организатору.',
  })
  @ValidateIf((_, value) => value !== null)
  @Matches(EVENT_ID_PATTERN)
  accountId: string | null;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 2147483647 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  assignmentVersion: number;

  @ApiPropertyOptional({
    format: 'password', writeOnly: true, description: 'Обязателен при передаче другому аккаунту.',
  })
  @ValidateIf((body, value) => body.accountId !== null || value !== undefined)
  @IsString()
  @MinLength(1)
  password?: string;
}

export class SecretaryAcceptInputDto {
  @ApiProperty({ minLength: 43, maxLength: 43, writeOnly: true })
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;
}

export class SecretaryAcceptedDto {
  @ApiProperty()
  eventId: string;
}

export class SecretaryAssignedVenueDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: 'integer' })
  number: number;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;
}

export class SecretaryAssignmentDto extends SecretaryAcceptedDto {
  @ApiProperty()
  title: string;

  @ApiProperty()
  orgName: string;

  @ApiProperty()
  isPublished: boolean;

  @ApiProperty({ type: [SecretaryAssignedVenueDto], description: 'До публикации турнира список пуст.' })
  venues: SecretaryAssignedVenueDto[];
}

export class SecretaryAssignmentsDto {
  @ApiProperty({ type: [SecretaryAssignmentDto] })
  items: SecretaryAssignmentDto[];
}

export class SecretaryAccessVenueDto extends SecretaryAssignedVenueDto {
  @ApiPropertyOptional()
  replacementRequested?: boolean;

  @ApiProperty({ type: 'integer' })
  assignmentVersion: number;

  @ApiProperty({ type: String, nullable: true })
  secretaryAccountId: string | null;

  @ApiProperty({ type: String, nullable: true })
  secretaryName: string | null;
}

export class SecretaryInvitationDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiPropertyOptional()
  applicant?: boolean;

  @ApiPropertyOptional()
  displayName?: string;

  @ApiPropertyOptional()
  publicId?: string;

  @ApiProperty({ type: [String] })
  venueIds: string[];

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ enum: ['pending', 'conflict'] })
  status: 'pending' | 'conflict';
}

export class SecretaryContactDto {
  @ApiProperty()
  accountId: string;

  @ApiProperty()
  displayName: string;

  @ApiPropertyOptional()
  publicId?: string;

  @ApiPropertyOptional({ description: 'Только при принятом приглашении по почте.' })
  email?: string;
}

export class SecretaryAccessDto extends SecretaryAcceptedDto {
  @ApiPropertyOptional()
  orgName?: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  secretaryProfile: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  secretaryUntil: string | null;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty()
  canActivate: boolean;

  @ApiProperty()
  locked: boolean;

  @ApiProperty()
  ended: boolean;

  @ApiProperty({ type: [SecretaryAccessVenueDto] })
  venues: SecretaryAccessVenueDto[];

  @ApiProperty({ type: [SecretaryInvitationDto] })
  invitations: SecretaryInvitationDto[];

  @ApiProperty({ type: [SecretaryContactDto] })
  secretaries: SecretaryContactDto[];
}
