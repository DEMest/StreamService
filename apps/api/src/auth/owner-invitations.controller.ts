import {
  BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode, NotFoundException,
  Param, Post, Req, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import * as bcrypt from 'bcrypt';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueConflict } from '../prisma/unique-conflict';
import { LEGACY_ACCOUNT_DOMAIN, verifiedAccount, type AccountRequest } from './account-identity';
import { normalizeAccountPublicId } from './account-public-id';
import { LogoutDto } from './auth.dto';
import { secretToken } from './email-codes.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OwnerInvitationsDto } from './ownership.dto';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

class CreateClubDto {
  @Matches(/^[a-z0-9][a-z0-9_-]{0,62}$/)
  slug: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(32)
  publicId?: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @ValidateIf((_, value) => value !== undefined)
  @IsEmail({ allow_utf8_local_part: false }) @MaxLength(254)
  email?: string;
}

const unclaimed = { isActive: true, ownerAccountId: null, legacyLoginEnabled: false };
const expiry = () => new Date(Date.now() + 24 * 60 * 60_000);

function missing(): never {
  throw new NotFoundException('Приглашение недоступно');
}

@Controller('v1/admin/owner-invitations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('superadmin')
export class CreateClubController {
  constructor(private readonly db: PrismaService, private readonly mail: MailService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async status() {
    const enabled = !!await this.db.authRollout.findUnique({ where: { name: 'organizations' } });
    const pending = await this.db.ownerInvitation.findMany({
      where: { organization: unclaimed }, select: { orgId: true, expiresAt: true },
    });
    return { enabled, pending };
  }

  private notify(email: string, slug: string) {
    const url = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    return this.mail.sendTo(email, 'Приглашение владельца в Лига Лайв',
      `Вас приглашают стать владельцем организации @${slug}.\n\n` +
      `Войдите или зарегистрируйтесь с этим адресом и примите приглашение в профиле в течение суток.\n${url}\n\n` +
      'Если вы не ожидали приглашение, проигнорируйте это письмо.').catch(() => false);
  }

  @Post()
  async create(@Body() input: CreateClubDto) {
    if (!await this.db.authRollout.findUnique({ where: { name: 'organizations' } })) missing();
    const { email, slug } = input;
    const publicId = normalizeAccountPublicId(input.publicId);
    if (email ? input.publicId !== undefined || email.endsWith(LEGACY_ACCOUNT_DOMAIN) : !publicId) {
      throw new BadRequestException('Укажите ID владельца или личную почту для приглашения');
    }
    // Поле обязательно у прежних клиентов схемы. Общего пароля у нового клуба нет.
    const passwordHash = await bcrypt.hash(secretToken(), 10);
    try {
      const orgId = await this.db.$transaction(async tx => {
        let ownerAccountId: string | undefined;
        if (publicId) {
          const owner = await tx.account.findUnique({
            where: { publicId, emailVerifiedAt: { not: null }, NOT: { email: { endsWith: LEGACY_ACCOUNT_DOMAIN } } },
            select: { id: true },
          });
          if (!owner) throw new BadRequestException('Подтверждённый профиль не найден');
          ownerAccountId = owner.id;
          await tx.account.update({ where: { id: owner.id }, data: { emailLoginRequired: true } });
        }
        const { id } = await tx.organization.create({
          data: { slug, name: slug, passwordHash, legacyLoginEnabled: false, ownerAccountId },
          select: { id: true },
        });
        if (email) await tx.ownerInvitation.create({ data: { orgId: id, email, expiresAt: expiry() } });
        if (ownerAccountId) await tx.ownershipAudit.create({
          data: { orgId: id, accountId: ownerAccountId, action: 'assign', result: 'completed' },
        });
        return id;
      });
      return { orgId, delivered: email ? await this.notify(email, slug) : undefined };
    } catch (error) {
      if (isUniqueConflict(error, 'slug') || isUniqueConflict(error, 'name')) {
        throw new ConflictException('Организация с таким адресом уже существует');
      }
      throw error;
    }
  }

  @Post(':orgId/resend')
  @HttpCode(200)
  async resend(@Param('orgId') orgId: string) {
    const entry = await this.db.$transaction(async tx => {
      const updated = await tx.ownerInvitation.updateMany({
        where: { orgId, organization: unclaimed }, data: { expiresAt: expiry() },
      });
      if (!updated.count) missing();
      return tx.ownerInvitation.findUniqueOrThrow({
        where: { orgId }, select: { email: true, organization: { select: { slug: true } } },
      });
    });
    return { delivered: await this.notify(entry.email, entry.organization.slug) };
  }
}

@ApiTags('auth')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@UseGuards(JwtAuthGuard)
@Controller('v1/auth/owner-invitations')
export class OwnerInvitationsController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: OwnerInvitationsDto })
  async list(@Req() req: AccountRequest) {
    const { email } = verifiedAccount(req);
    const invitations = await this.db.ownerInvitation.findMany({
      where: { email, expiresAt: { gt: new Date() }, organization: unclaimed },
      select: { orgId: true, expiresAt: true, organization: { select: { name: true } } },
    });
    return { invitations: invitations.map(({ organization, ...row }) => ({ ...row, name: organization.name })) };
  }

  @Post(':orgId/accept')
  @HttpCode(200)
  @ApiOkResponse({ type: LogoutDto })
  async accept(@Req() req: AccountRequest, @Param('orgId') orgId: string) {
    const { id, email, credentialVersion } = verifiedAccount(req);
    await this.db.$transaction(async tx => {
      const account = await tx.account.updateMany({
        where: { id, email, credentialVersion, emailVerifiedAt: { not: null } }, data: { emailLoginRequired: true },
      });
      if (!account.count) missing();
      const invitation = await tx.ownerInvitation.deleteMany({ where: { orgId, email, expiresAt: { gt: new Date() } } });
      if (!invitation.count) missing();
      const org = await tx.organization.updateMany({
        where: { id: orgId, ...unclaimed }, data: { ownerAccountId: id },
      });
      if (!org.count) missing();
      await tx.ownershipAudit.create({ data: { orgId, accountId: id, action: 'accept', result: 'completed' } });
    });
    return { ok: true };
  }
}
