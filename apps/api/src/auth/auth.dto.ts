import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, IsString } from 'class-validator';
import type { JwtPayload } from './auth.service';

const roles: JwtPayload['role'][] = ['superadmin', 'org_admin', 'ad_manager'];

export class LoginDto {
  @ApiProperty()
  @IsString()
  login: string;

  @ApiProperty({ format: 'password', writeOnly: true })
  @IsString()
  password: string;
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

  @ApiPropertyOptional({ description: 'Access JWT, выдаётся вместе с refreshToken в режиме приложения.' })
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

  @ApiPropertyOptional({ type: 'integer', description: 'Время выпуска JWT в секундах Unix.' })
  iat?: number;

  @ApiPropertyOptional({ type: 'integer', description: 'Время окончания действия JWT в секундах Unix.' })
  exp?: number;
}

export class LogoutDto {
  @ApiProperty({ type: Boolean })
  ok: boolean;
}
