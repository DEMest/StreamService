import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { LogoutDto, RefreshSessionDto } from './auth.dto';
import { ChallengeIdDto, VerifyCodeDto } from './email-login.dto';

export class ResendCheckDto extends IntersectionType(ChallengeIdDto, RefreshSessionDto) {}

export class ResumeSessionDto extends IntersectionType(VerifyCodeDto, RefreshSessionDto) {}

export class DeviceIdDto {
  @ApiProperty() @Matches(/^[0-9a-f]{64}$/) id: string;
}

export class DeviceDto {
  @ApiProperty() id: string;
  @ApiProperty() clientLabel: string;
  @ApiPropertyOptional({ description: 'До первого запроса старого сеанса подпись и время активности неизвестны.' })
  detailsPending?: boolean;
  @ApiProperty({ format: 'date-time' }) lastSeenAt: string;
  @ApiPropertyOptional({ format: 'date-time' }) trustedUntil?: string;
  @ApiPropertyOptional({ format: 'date-time' }) verifiedUntil?: string;
  @ApiProperty() current: boolean;
  @ApiProperty() active: boolean;
}

export class DevicesDto {
  @ApiProperty({ type: [DeviceDto] }) devices: DeviceDto[];
}

export class ConfirmDeviceDto extends LogoutDto {
  @ApiPropertyOptional({ description: 'Обновлённый секрет установки приложения.' }) deviceToken?: string;
}
