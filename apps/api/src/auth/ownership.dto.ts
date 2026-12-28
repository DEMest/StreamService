import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEmail, IsObject, IsString, Length, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { AccountConsentDto } from './account.dto';
import { GrantDto, PasswordDto } from './recovery.dto';

export class OwnerRegistrationDto extends AccountConsentDto {
  @ApiProperty()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(1, 80)
  displayName: string;

  @ApiProperty({ pattern: '^[0-9]{3}$' })
  @Matches(/^\d{3}$/)
  countryCode: string;
}

export class StartOwnershipDto extends PasswordDto {
  @ApiPropertyOptional({ writeOnly: true })
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @Length(1, 128)
  orgPassword?: string;

  @ApiPropertyOptional({ format: 'email' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @ValidateIf((_, value) => value !== undefined)
  @IsEmail({ allow_utf8_local_part: false }) @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ type: OwnerRegistrationDto })
  @ValidateIf((_, value) => value !== undefined)
  @IsObject() @ValidateNested() @Type(() => OwnerRegistrationDto)
  registration?: OwnerRegistrationDto;
}

export class OwnershipStatusDto {
  @ApiProperty() busy: boolean;
}

export class OwnershipGrantDto extends GrantDto {
  @ApiProperty() organization: string;
  @ApiProperty() displayName: string;
  @ApiProperty() busy: boolean;
}

export class OwnerInvitationDto {
  @ApiProperty() orgId: string;
  @ApiProperty() name: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
}

export class OwnerInvitationsDto {
  @ApiProperty({ type: [OwnerInvitationDto] }) invitations: OwnerInvitationDto[];
}
