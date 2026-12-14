import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, IsBoolean, IsString, ValidateIf } from 'class-validator';
import { AccountStateDto } from './account.dto';
import type { JwtPayload } from './auth.service';

const roles: JwtPayload['role'][] = ['superadmin', 'org_admin', 'ad_manager', 'account'];

export class LoginDto {
  @ApiProperty({ description: 'Почта аккаунта или прежний логин организации / служебной учётной записи.' })
  @IsString()
  login: string;

  @ApiProperty({ format: 'password', writeOnly: true })
  @IsString()
  password: string;

  @ApiPropertyOptional({ description: 'При true вход только для сотрудников платформы и менеджеров рекламы.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  staffOnly?: boolean;
}

export class RefreshSessionDto {
  // Проверка в контроллере сохраняет 401 для битого токена даже при валидной cookie.
  @ApiPropertyOptional({ type: String, description: 'Refresh JWT приложения. Имеет приоритет перед cookie.' })
  @Allow()
  refreshToken?: unknown;
}

export class SessionDto {
  @ApiProperty({ enum: roles })
  role: JwtPayload['role'];

  @ApiProperty()
  login: string;

  @ApiProperty({ type: String, nullable: true })
  orgId: string | null;

  @ApiPropertyOptional({ type: AccountStateDto })
  account?: AccountStateDto;

  @ApiPropertyOptional({ description: 'Access JWT приложения. При смене контекста refreshToken сохраняется.' })
  accessToken?: string;

  @ApiPropertyOptional({ description: 'Refresh JWT, выдаётся вместе с accessToken в режиме приложения.' })
  refreshToken?: string;
}

export class CurrentUserDto {
  @ApiProperty()
  sub: string;

  @ApiProperty({ enum: roles })
  role: JwtPayload['role'];

  @ApiPropertyOptional()
  orgId?: string;

  @ApiPropertyOptional()
  orgSlug?: string;

  @ApiPropertyOptional({ enum: ['access'], description: 'Отсутствует у старых access-токенов.' })
  type?: 'access';

  @ApiPropertyOptional()
  accountId?: string;

  @ApiPropertyOptional({ type: AccountStateDto })
  account?: AccountStateDto;

  @ApiPropertyOptional({ type: 'integer', description: 'Время выпуска JWT в секундах Unix.' })
  iat?: number;

  @ApiPropertyOptional({ type: 'integer', description: 'Время окончания действия JWT в секундах Unix.' })
  exp?: number;
}

export class LogoutDto {
  @ApiProperty({ type: Boolean })
  ok: boolean;
}
