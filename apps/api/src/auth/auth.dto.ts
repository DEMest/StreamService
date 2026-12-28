import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, IsBoolean, IsIn, IsString, Matches, ValidateIf } from 'class-validator';
import { AccountStateDto } from './account.dto';
import type { JwtPayload } from './auth.service';

const roles: JwtPayload['role'][] = ['superadmin', 'org_admin', 'ad_manager', 'account'];
const panelRoles = ['superadmin', 'ad_manager'] as const;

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

export class PanelTicketDto {
  @ApiProperty({ description: 'Одноразовый код перехода в кабинет. Действует 60 секунд.' })
  ticket: string;

  @ApiProperty({ format: 'uri', description: 'HTTPS-адрес кабинета для текущей роли.' })
  origin: string;
}

export class PanelSessionDto {
  @ApiProperty({ writeOnly: true })
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  ticket: string;

  @ApiProperty({ enum: [...panelRoles] })
  @IsIn(panelRoles)
  role: typeof panelRoles[number];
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

export class OrganizationSecurityDto {
  @ApiProperty() orgId: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['bind', 'verify-owner', 'owner', 'finish', 'protected'] })
  action: 'bind' | 'verify-owner' | 'owner' | 'finish' | 'protected';
}

export class CurrentUserDto {
  @ApiPropertyOptional({ type: OrganizationSecurityDto })
  organizationSecurity?: OrganizationSecurityDto;

  @ApiPropertyOptional()
  emailLoginRequired?: boolean;

  @ApiPropertyOptional()
  hasOwnerInvitations?: boolean;

  @ApiProperty()
  sub: string;

  @ApiPropertyOptional({ description: 'Служебный ID виден только главному администратору в его сессии.' })
  staffId?: string;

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
