import { ApiProperty, IntersectionType } from '@nestjs/swagger';
import { IsIn, IsString, Length, Matches } from 'class-validator';
import { AccountEmailDto } from './account.dto';
import { ChallengeIdDto, VerifyCodeDto } from './email-login.dto';

export class PasswordDto {
  @ApiProperty({ format: 'password', writeOnly: true })
  @IsString() @Length(1, 128)
  password: string;
}

class ChangePurposeDto {
  @ApiProperty({ enum: ['backup', 'change'] })
  @IsIn(['backup', 'change'])
  purpose: 'backup' | 'change';
}

export class BeginChangeDto extends IntersectionType(PasswordDto, ChangePurposeDto) {}

export class ResendChangeDto extends IntersectionType(ChallengeIdDto, ChangePurposeDto) {}

export class RecoveryStartDto extends IntersectionType(PasswordDto, AccountEmailDto) {
  @ApiProperty({ writeOnly: true })
  @IsString() @Length(1, 64)
  recoveryCode: string;
}

export class GrantDto {
  @ApiProperty() grant: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
}

export class GrantInputDto {
  @ApiProperty({ writeOnly: true }) @Matches(/^[\w-]{43}$/) grant: string;
}

export class NewAddressDto extends IntersectionType(GrantInputDto, AccountEmailDto) {}

export class ResendAddressDto extends IntersectionType(GrantInputDto, ChallengeIdDto) {}

export class ConfirmAddressDto extends IntersectionType(GrantInputDto, VerifyCodeDto) {}

export class RecoveryCodesDto {
  @ApiProperty({ type: [String] }) recoveryCodes: string[];
}
