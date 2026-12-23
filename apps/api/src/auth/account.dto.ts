import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsEmail, IsString, Length, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { CONSENT_VERSION_MAX } from '../common/consent';

function trim({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.trim() : value;
}

export class AccountEmailDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail({ allow_utf8_local_part: false })
  @MaxLength(254)
  email: string;
}

export class AccountConsentDto {
  @ApiProperty({ enum: [true] })
  @Equals(true)
  consent: boolean;

  @ApiProperty({ maxLength: CONSENT_VERSION_MAX })
  @IsString()
  @Length(1, CONSENT_VERSION_MAX)
  consentVersion: string;
}

export class AccountRegistrationDto extends IntersectionType(AccountEmailDto, AccountConsentDto) {
  @ApiProperty({ minLength: 8, maxLength: 72, format: 'password', writeOnly: true })
  @IsString()
  @Length(8, 72)
  password: string;

  @ApiProperty({ maxLength: 80 })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  displayName: string;
}

export class AccountPasswordLinkDto {
  @ApiProperty({ minLength: 43, maxLength: 43, writeOnly: true })
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;

  @ApiProperty({ minLength: 8, maxLength: 72, format: 'password', writeOnly: true })
  @IsString()
  @Length(8, 72)
  password: string;
}

export class AccountVerificationDto extends AccountPasswordLinkDto {
  @ApiPropertyOptional({ pattern: '^[0-9]{3}$', description: 'Код страны M49. По умолчанию 000 — не указывать.' })
  @ValidateIf((_body, code) => code !== undefined)
  @Matches(/^[0-9]{3}$/)
  countryCode?: string;
}

export class AccountIdSelectionDto {
  @ApiProperty({ description: 'Аккаунт, для которого открыта форма выбора страны.' })
  @IsString()
  @Length(1, 64)
  accountId: string;

  @ApiProperty({ pattern: '^[0-9]{3}$', description: 'Код страны M49 или 000 — не указывать.' })
  @Matches(/^[0-9]{3}$/)
  countryCode: string;
}

export class AccountCountryDto {
  @ApiProperty()
  code: string;

  @ApiProperty()
  name: string;
}

export class AccountIdOptionsDto {
  @ApiProperty({ type: [AccountCountryDto] })
  countries: AccountCountryDto[];

  @ApiPropertyOptional({ description: 'Подсказка по IP, которую можно заменить или пропустить.' })
  suggestedCountry?: string;

  @ApiPropertyOptional({ enum: ['db-ip'], description: 'Поставщик данных для указания источника рядом с подсказкой.' })
  countrySource?: 'db-ip';

  @ApiPropertyOptional({ format: 'date-time', description: 'Дата завершения переноса старых аккаунтов.' })
  deadline?: string;
}

export class AccountIdResultDto {
  @ApiProperty({ pattern: '^[0-9]{15}$' })
  publicId: string;
}

export class AccountContextDto {
  @ApiProperty({ type: String, nullable: true, description: 'ID организации или null для личного контекста.' })
  @ValidateIf((_body, orgId) => orgId !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  orgId: string | null;
}

export class AccountOrganizationDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  slug: string;
}

export class AccountStateDto {
  @ApiPropertyOptional({ description: 'Технический владелец организации без личной почты.' })
  technical?: boolean;

  @ApiPropertyOptional({ description: 'Владельцу подтверждённого аккаунта предлагается выбрать страну для ID.' })
  needsPublicId?: boolean;

  @ApiPropertyOptional()
  hasDelegatedEvents?: boolean;

  @ApiPropertyOptional()
  hasDelegatedStreams?: boolean;

  @ApiProperty()
  id: string;

  @ApiProperty()
  needsConsent: boolean;

  @ApiProperty({ description: 'Текущая редакция политики и соглашения.' })
  consentVersion: string;

  @ApiProperty()
  needsContextSelection: boolean;

  @ApiProperty({ type: [AccountOrganizationDto] })
  organizations: AccountOrganizationDto[];
}

export class AccountProfileUpdateDto {
  @ApiProperty({ maxLength: 80 })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  displayName: string;
}

export class AccountProfileDto {
  @ApiProperty({ type: String, nullable: true })
  publicId: string | null;

  @ApiProperty()
  publicProfile: boolean;

  @ApiProperty()
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  displayName: string;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl: string | null;
}

export class AccountAvatarUploadDto {
  @ApiProperty({ type: 'string', format: 'binary' })
  file: unknown;
}
