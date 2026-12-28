import {
  BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, NotFoundException,
  Param, Post, Req, Res, UseGuards,
} from '@nestjs/common';
import { ApiAcceptedResponse, ApiHeader, ApiOkResponse, ApiProperty, ApiPropertyOptional, ApiTags, IntersectionType } from '@nestjs/swagger';
import { IsString, Length, Matches, ValidateIf } from 'class-validator';
import type { Request, Response } from 'express';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AccountEmailDto } from './account.dto';
import { LEGACY_ACCOUNT_DOMAIN, type AccountRequest } from './account-identity';
import { attemptClient, beginAttempt } from './attempt-client';
import { LogoutDto } from './auth.dto';
import { EmailCodesService, proof } from './email-codes.service';
import { ChallengeDto, ResendSignInDto, VerifyCodeDto } from './email-login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { MAIN_EMAIL } from './login-identity.service';
import { PasswordDto } from './recovery.dto';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

class AssignEmailDto extends IntersectionType(PasswordDto, AccountEmailDto) {}

class ActivateStaffDto extends AssignEmailDto {
  @ApiProperty() @IsString() @Length(1, 150) login: string;
}

class ActivationDto extends ChallengeDto {
  @ApiPropertyOptional() clientKey?: string;
}

class ConfirmStaffDto extends VerifyCodeDto {
  @ApiPropertyOptional({ writeOnly: true })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[\w-]{43}$/)
  clientKey?: string;
}

function unsuitable(): never {
  throw new BadRequestException('Проверьте служебный логин, пароль и назначенную почту');
}

@Controller('v1/admin/staff-email')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('superadmin')
export class AssignStaffEmailController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list() {
    const rows = await this.db.user.findMany({
      orderBy: { login: 'asc' },
      select: {
        id: true, login: true, role: true, email: true, emailVerifiedAt: true, emailLoginRequired: true,
        activationPending: true, mainAdminIdentity: { select: { staffId: true } },
      },
    });
    return rows.map(({ mainAdminIdentity, ...user }) => {
      const main = !!mainAdminIdentity && user.role === 'superadmin';
      return { ...user, main, email: main ? MAIN_EMAIL : user.email };
    });
  }

  @Post(':id')
  @HttpCode(200)
  async assign(@Param('id') id: string, @Body() input: AssignEmailDto, @Req() req: AccountRequest) {
    const current = await this.db.user.findUnique({ where: { id: req.user!.sub, role: 'superadmin' } });
    if (!current || !await bcrypt.compare(input.password, current.passwordHash)) unsuitable();
    const email = input.email.toLowerCase();
    if (email === MAIN_EMAIL || email.endsWith(LEGACY_ACCOUNT_DOMAIN)) throw new BadRequestException('Выберите другой адрес');
    const changed = await this.db.user.updateMany({
      where: { id, mainAdminIdentity: null, emailVerifiedAt: null, emailLoginRequired: false }, data: { email },
    });
    if (!changed.count) throw new ConflictException('Изменить назначенный адрес нельзя');
    return { ok: true };
  }
}

@ApiTags('auth')
@ApiHeader({ name: APP_CLIENT_HEADER, required: false, schema: { type: 'string', enum: [APP_CLIENT_VALUE] } })
@Controller('v1/auth/staff')
export class ActivateStaffController {
  constructor(private readonly db: PrismaService, private readonly codes: EmailCodesService) {}

  @Post('activate')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ActivationDto })
  async activate(@Body() input: ActivateStaffDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.db.user.findUnique({ where: { login: input.login }, include: { mainAdminIdentity: true } });
    if (!user || user.emailVerifiedAt || user.emailLoginRequired) unsuitable();
    const main = user.role === 'superadmin' && user.mainAdminIdentity;
    const email = main ? MAIN_EMAIL : user.email;
    if (!email || email !== input.email.toLowerCase()) unsuitable();
    if (user.activationPending) {
      if (input.password.length < 8 || Buffer.byteLength(input.password) > 72) {
        throw new BadRequestException('Задайте пароль от 8 символов до 72 байт');
      }
    } else if (!await bcrypt.compare(input.password, user.passwordHash)) unsuitable();
    const attempt = beginAttempt(req);
    const challenge = await this.codes.issue({
      purpose: 'staff', subject: 'staff:' + user.id, email, client: attempt.client,
      credential: proof('activate', user.id, email, user.role, user.passwordHash, user.activationPending),
      details: user.activationPending ? { passwordHash: await bcrypt.hash(input.password, 10) } : {},
    });
    return { ...challenge, ...attempt.bind(res) };
  }

  @Post('resend')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @ApiAcceptedResponse({ type: ChallengeDto })
  resend(@Body() input: ResendSignInDto, @Req() req: Request) {
    return this.codes.resend(input.challengeId, attemptClient(req, input.clientKey), 'staff');
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  async confirm(@Body() input: ConfirmStaffDto, @Req() req: Request) {
    const client = attemptClient(req, input.clientKey);
    const row = await this.codes.consume(input.challengeId, input.code, client, 'staff');
    const id = row.subject.slice('staff:'.length);
    const user = await this.db.user.findUnique({ where: { id }, include: { mainAdminIdentity: true } });
    if (!user) throw new NotFoundException('Сотрудник не найден');
    const main = user.role === 'superadmin' && user.mainAdminIdentity;
    const email = main ? MAIN_EMAIL : user.email;
    if (row.email !== email || row.credential !== proof('activate', id, email, user.role, user.passwordHash, user.activationPending)) {
      unsuitable();
    }
    const updated = await this.db.user.updateMany({
      where: {
        id, role: user.role, passwordHash: user.passwordHash, email: user.email,
        emailVerifiedAt: null, emailLoginRequired: false, activationPending: user.activationPending,
      },
      data: {
        email, emailVerifiedAt: new Date(), emailLoginRequired: true, activationPending: false,
        ...(user.activationPending && { passwordHash: (row.details as { passwordHash: string }).passwordHash }),
      },
    });
    if (!updated.count) unsuitable();
    return { ok: true };
  }
}
