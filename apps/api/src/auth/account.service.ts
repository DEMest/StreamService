import {
  BadRequestException, HttpStatus, Injectable, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { ApiException } from '../common/api/api-error';
import { ConsentInput, requireConsent } from '../common/consent';
import { version } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueConflict } from '../prisma/unique-conflict';
import { revokeAccountAccess } from './auth-grants';
import { TRUST_DURATION } from './session-info';
import { isAccountCountry } from './account-public-id';
import { AccountPublicIdIssuer } from './account-public-id-issuer';
import { backfillCountry, LEGACY_ACCOUNT_DOMAIN } from './legacy-account';
import { emailKeyConfigured } from './email-codes.service';
import { firstCodes } from './recovery-codes';
import { accountState, AccountSessionsService } from './account-sessions.service';
import type { AccountSessionRecord } from './account-sessions.service';
import type { AccountPasswordLinkDto, AccountRegistrationDto, AccountVerificationDto } from './account.dto';

const VERIFY_TTL = 24 * 60 * 60 * 1000;
const RESET_TTL = 30 * 60 * 1000;
const SEND_COOLDOWN = 60 * 1000;

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function checkPasswordSize(password: string): void {
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new BadRequestException('Пароль должен занимать не более 72 байт');
  }
}

export function validateCountry(code: string): void {
  if (!isAccountCountry(code)) throw new BadRequestException('Выберите страну из списка или «Не указывать»');
}

export function currentConsent(input: ConsentInput) {
  const consent = requireConsent(input);
  if (consent.consentVersion !== version) {
    throw new ApiException(HttpStatus.CONFLICT, 'CONSENT_VERSION_CHANGED', 'Обновите страницу с документами');
  }
  return consent;
}

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: AccountSessionsService,
    private readonly mail: MailService,
    private readonly ids: AccountPublicIdIssuer,
  ) {}

  async register(input: AccountRegistrationDto): Promise<void> {
    const consent = currentConsent(input);
    checkPasswordSize(input.password);
    const email = input.email.trim().toLowerCase();
    if (email.endsWith(LEGACY_ACCOUNT_DOMAIN)) {
      throw new BadRequestException('Введите адрес электронной почты');
    }
    const rollout = await this.prisma.authRollout.findUnique({ where: { name: 'accounts' } });
    const token = randomBytes(32).toString('base64url');
    const link = this.mailLink('verifyEmail', token);
    const now = Date.now();
    const data = {
      ...consent,
      ...(rollout && { emailLoginRequired: true }),
      displayName: input.displayName,
      passwordHash: await bcrypt.hash(input.password, 10),
      verifyTokenHash: digest(token),
      verifyExpiresAt: new Date(now + VERIFY_TTL),
    };
    try {
      await this.prisma.account.create({ data: { email, ...data } });
    } catch (error) {
      if (!isUniqueConflict(error, 'email')) throw error;
      const renewed = await this.prisma.account.updateMany({
        where: {
          email,
          emailVerifiedAt: null,
          verifyExpiresAt: { lte: new Date(now + VERIFY_TTL - SEND_COOLDOWN) },
        },
        data,
      });
      if (renewed.count === 0) return;
    }
    void this.mail.sendTo(email, 'Подтверждение почты Лига Лайв', `Подтвердите адрес в течение 24 часов:\n${link}`);
  }

  async verifyEmail(input: AccountVerificationDto, clientLabel: string) {
    checkPasswordSize(input.password);
    const country = input.countryCode ?? '000';
    validateCountry(country);
    const verifyTokenHash = digest(input.token);
    const now = new Date();
    const account = await this.prisma.account.findUnique({
      where: { verifyTokenHash },
      select: {
        id: true, email: true, emailLoginRequired: true, codesIssuedAt: true, verifyExpiresAt: true, passwordHash: true, credentialVersion: true,
        createdAt: true, publicId: true, idBackfill: { select: { serial: true } },
      },
    });
    if (!account || !account.verifyExpiresAt || account.verifyExpiresAt <= now ||
        !(await bcrypt.compare(input.password, account.passwordHash))) {
      throw this.invalidLink();
    }
    // Ссылка могла быть отправлена до запуска проверки для новых профилей.
    const emailLoginRequired = account.emailLoginRequired ||
      !!await this.prisma.authRollout.findUnique({ where: { name: 'accounts' } });
    if (emailLoginRequired && !emailKeyConfigured()) {
      throw new ServiceUnavailableException('Подтверждение почты временно недоступно');
    }
    // Номер и подтверждение сохраняются одним UPDATE. При коллизии ссылка остаётся действительной.
    const verify = (publicId?: string) => this.prisma.account.updateMany({
      where: {
        id: account.id, verifyTokenHash, verifyExpiresAt: { gt: new Date() }, emailVerifiedAt: null,
        publicId: publicId ? null : { not: null },
      },
      data: { emailVerifiedAt: now, emailLoginRequired, verifyTokenHash: null, verifyExpiresAt: null, publicId },
    });
    const prefix = account.idBackfill ? backfillCountry(account.email) : country;
    const issued = account.publicId ? undefined
      : await this.ids.issue(prefix, account.createdAt, verify, account.idBackfill?.serial);
    // Старому аккаунту номер мог выдать параллельный перенос. Подтверждаем только почту.
    if (!issued?.count && !(await verify()).count) throw this.invalidLink();
    return this.prisma.$transaction(async tx => {
      const session = await this.sessions.open(account.id, account.credentialVersion, {
        clientLabel,
        verifiedUntil: emailLoginRequired ? new Date(Date.now() + TRUST_DURATION) : undefined,
      }, tx);
      return { ...session, recoveryCodes: await firstCodes(tx, { ...account, emailLoginRequired }) };
    });
  }

  async forgotPassword(rawEmail: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const token = randomBytes(32).toString('base64url');
    const link = this.mailLink('resetPassword', token);
    const now = Date.now();
    const updated = await this.prisma.account.updateMany({
      where: {
        email,
        emailVerifiedAt: { not: null },
        OR: [
          { resetExpiresAt: null },
          { resetExpiresAt: { lte: new Date(now + RESET_TTL - SEND_COOLDOWN) } },
        ],
      },
      data: { resetTokenHash: digest(token), resetExpiresAt: new Date(now + RESET_TTL) },
    });
    if (updated.count === 1) {
      void this.mail.sendTo(email, 'Восстановление пароля Лига Лайв', `Задайте новый пароль за 30 минут:\n${link}`);
    }
  }

  async resetPassword(input: AccountPasswordLinkDto): Promise<void> {
    checkPasswordSize(input.password);
    const resetTokenHash = digest(input.token);
    const passwordHash = await bcrypt.hash(input.password, 10);
    await this.prisma.$transaction(async tx => {
      const updated = await tx.account.updateManyAndReturn({
        where: { resetTokenHash, resetExpiresAt: { gt: new Date() }, emailVerifiedAt: { not: null } },
        data: {
          passwordHash, credentialVersion: { increment: 1 }, resetTokenHash: null, resetExpiresAt: null,
        },
        select: { id: true },
      });
      if (updated.length !== 1) throw this.invalidLink();
      await revokeAccountAccess(tx, updated[0].id);
    });
  }

  private invalidLink(): ApiException {
    return new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_ACCOUNT_LINK', 'Проверьте пароль и срок действия ссылки');
  }

  private mailLink(kind: 'verifyEmail' | 'resetPassword', token: string): string {
    if (!this.mail.canSendToRecipient()) {
      throw new ServiceUnavailableException('Отправка писем временно недоступна');
    }
    const url = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    // Фрагмент читается экраном профиля и не отправляется в запросе к сайту.
    url.hash = new URLSearchParams({ [kind]: token }).toString();
    return url.toString();
  }

  // При подтверждении действия неверный пароль не означает, что истекла сессия Студии.
  async confirmPassword(email: string, password: string) {
    try {
      return await this.checkPassword(email, password);
    } catch (error) {
      if (error instanceof UnauthorizedException) throw new BadRequestException('Проверьте почту и пароль личного профиля');
      throw error;
    }
  }

  async checkPassword(rawEmail: string, password: string) {
    const email = rawEmail.trim().toLowerCase();
    const account = await this.prisma.account.findUnique({
      where: { email },
      include: {
        organizations: { where: { isActive: true, legacyLoginEnabled: true }, select: { passwordHash: true } },
      },
    });
    const legacy = email.endsWith(LEGACY_ACCOUNT_DOMAIN);
    const hash = legacy ? account?.organizations[0]?.passwordHash : account?.passwordHash;
    if (!hash || !(await bcrypt.compare(password, hash))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!legacy && !account!.emailVerifiedAt) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'EMAIL_VERIFICATION_REQUIRED', 'Подтвердите адрес электронной почты');
    }
    return account!;
  }

  async acceptConsent(session: AccountSessionRecord, input: ConsentInput) {
    const account = await this.prisma.account.update({
      where: { id: session.accountId },
      data: currentConsent(input),
    });
    return accountState({ ...session.account, consentAt: account.consentAt, consentVersion: account.consentVersion });
  }
}
