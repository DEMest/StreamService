import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, Matches, ValidateIf } from 'class-validator';

import { LoginDto, SessionDto } from './auth.dto';

export class SignInDto extends LoginDto {
  @ApiPropertyOptional({ writeOnly: true, description: 'Секрет доверенной установки приложения.' })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[\w-]{43}$/)
  deviceToken?: string;
}

export class SignInSessionDto extends SessionDto {
  @ApiPropertyOptional({ type: [String], description: 'При первой настройке защиты. Показываются один раз.' })
  recoveryCodes?: string[];

  @ApiPropertyOptional({ description: 'Только для приложения при явном выборе доверия.' })
  deviceToken?: string;
}

export class ChallengeDto {
  @ApiProperty() challengeId: string;
  @ApiProperty() maskedEmail: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({ format: 'date-time' }) resendAt: string;
}

export class SignInChallengeDto extends ChallengeDto {
  @ApiProperty() canTrust: boolean;
  @ApiPropertyOptional({ description: 'Ключ проверки только для приложения. Сайт использует HttpOnly-cookie.' })
  clientKey?: string;
}

export class ChallengeIdDto {
  @ApiProperty()
  @Matches(/^[\w-]{43}$/)
  challengeId: string;
}

export class VerifyCodeDto extends ChallengeIdDto {
  @ApiProperty({ pattern: '^[0-9]{6}$', writeOnly: true })
  @Matches(/^\d{6}$/)
  code: string;
}

export class ResendSignInDto extends ChallengeIdDto {
  @ApiPropertyOptional({ writeOnly: true })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[\w-]{43}$/)
  clientKey?: string;
}

export class VerifySignInDto extends ResendSignInDto {
  @ApiProperty({ pattern: '^[0-9]{6}$', writeOnly: true })
  @Matches(/^\d{6}$/)
  code: string;

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  trust?: boolean;
}
