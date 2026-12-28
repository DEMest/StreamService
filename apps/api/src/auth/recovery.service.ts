import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { Account } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueConflict } from '../prisma/unique-conflict';
import { MailService } from '../notify/mail.service';
import { AccountService } from './account.service';
import { AccountRequest, LEGACY_ACCOUNT_DOMAIN, verifiedAccount } from './account-identity';
import { AuthMetrics } from './auth.metrics';
import { hashCode, replaceCodes } from './recovery-codes';
import { makeGrant, readGrant, revokeAccountAccess } from './auth-grants';
import { EmailCodesService, proof } from './email-codes.service';
import { VerifyCodeDto } from './email-login.dto';
import { BeginChangeDto, ConfirmAddressDto, NewAddressDto, RecoveryStartDto, ResendAddressDto, ResendChangeDto } from './recovery.dto';

function invalid(): never {
  throw new BadRequestException('Проверьте данные и повторите подтверждение');
}

function key(account: Pick<Account, 'email' | 'id' | 'credentialVersion'>) {
  return proof('recovery', account.id, account.credentialVersion, account.email);
}

@Injectable()
export class RecoveryService {
  constructor(
    private readonly db: PrismaService,
    private readonly accounts: AccountService,
    private readonly codes: EmailCodesService,
    private readonly mail: MailService,
    private readonly metrics: AuthMetrics,
  ) {}

  async begin(req: AccountRequest, input: BeginChangeDto) {
    const current = verifiedAccount(req);
    const account = await this.accounts.confirmPassword(current.email, input.password);
    if (account.id !== current.id || !account.emailLoginRequired) invalid();
    return this.codes.issue({
      subject: 'account:' + current.id, client: req.accountSession!.id, purpose: input.purpose,
      email: current.email, credential: key(current), details: {},
    });
  }

  resend(req: AccountRequest, input: ResendChangeDto) {
    verifiedAccount(req);
    return this.codes.resend(input.challengeId, req.accountSession!.id, input.purpose);
  }

  private async check(req: AccountRequest, input: VerifyCodeDto, purpose: 'backup' | 'change') {
    const current = verifiedAccount(req);
    const row = await this.codes.consume(input.challengeId, input.code, req.accountSession!.id, purpose);
    if (key(current) !== row.credential || row.subject !== 'account:' + current.id) invalid();
    return current;
  }

  async rotate(req: AccountRequest, input: VerifyCodeDto) {
    const { id, credentialVersion } = await this.check(req, input, 'backup');
    return this.db.$transaction(async tx => {
      const updated = await tx.account.updateMany({ where: { id, credentialVersion }, data: { codesIssuedAt: new Date() } });
      if (!updated.count) invalid();
      await tx.authGrant.deleteMany({ where: { subject: 'account:' + id, purpose: 'recovery' } });
      return { recoveryCodes: await replaceCodes(tx, id) };
    });
  }

  async change(req: AccountRequest, input: VerifyCodeDto, client: string) {
    const account = await this.check(req, input, 'change');
    return makeGrant(this.db, {
      subject: 'account:' + account.id, purpose: 'recovery', credential: key(account), client,
      details: { sessionId: req.accountSession!.id },
    });
  }

  async start(input: RecoveryStartDto, client: string) {
    const account = await this.accounts.confirmPassword(input.email, input.password);
    if (!account.emailLoginRequired || !account.emailVerifiedAt) invalid();
    return this.db.$transaction(async tx => {
      const used = await tx.recoveryCode.deleteMany({ where: {
        accountId: account.id, codeHash: hashCode(account.id, input.recoveryCode),
      } });
      if (used.count !== 1) invalid();
      return makeGrant(tx, {
        subject: 'account:' + account.id, purpose: 'recovery', credential: key(account), client, details: {},
      });
    });
  }

  private async permit(grant: string, client: string) {
    const row = await readGrant(this.db, grant, 'recovery', client);
    const account = await this.db.account.findUnique({ where: { id: row.subject.slice('account:'.length) } });
    if (!account || row.credential !== key(account)) invalid();
    const sessionId = (row.details as { sessionId?: string }).sessionId;
    if (sessionId && !await this.db.accountSession.findUnique({
      where: { id: sessionId, accountId: account.id, expiresAt: { gt: new Date() } },
    })) invalid();
    return { row, account };
  }

  async address(input: NewAddressDto, client: string) {
    const { row } = await this.permit(input.grant, client);
    const email = input.email.toLowerCase();
    if (email.endsWith(LEGACY_ACCOUNT_DOMAIN)) invalid();
    if (await this.db.account.findUnique({ where: { email }, select: { id: true } })) {
      throw new ConflictException('Этот адрес уже используется');
    }
    return this.codes.issue({
      purpose: 'address', email, subject: row.subject, credential: row.credential, client: input.grant, details: {},
    });
  }

  async resendAddress(input: ResendAddressDto, client: string) {
    await this.permit(input.grant, client);
    return this.codes.resend(input.challengeId, input.grant, 'address');
  }

  async confirm(input: ConfirmAddressDto, client: string) {
    const { row, account } = await this.permit(input.grant, client);
    const result = await this.codes.consume(input.challengeId, input.code, input.grant, 'address');
    if (result.credential !== row.credential || result.subject !== row.subject) invalid();
    const now = new Date();
    try {
      await this.db.$transaction(async tx => {
        const used = await tx.authGrant.deleteMany({ where: { id: row.id, expiresAt: { gt: now } } });
        if (used.count !== 1) invalid();
        const updated = await tx.account.updateMany({
          where: { id: account.id, credentialVersion: account.credentialVersion, email: account.email },
          data: {
            email: result.email, emailVerifiedAt: now, credentialVersion: { increment: 1 }, codesIssuedAt: null,
            resetTokenHash: null, resetExpiresAt: null, verifyTokenHash: null, verifyExpiresAt: null,
          },
        });
        if (!updated.count) invalid();
        await revokeAccountAccess(tx, account.id);
        await tx.recoveryCode.deleteMany({ where: { accountId: account.id } });
        // Адрес может перейти другому человеку. Действующие назначения связаны с ID.
        await tx.ownerInvitation.deleteMany({ where: { email: account.email } });
        await tx.studioExecutor.updateMany({
          where: { accountId: null, invitation: { email: account.email } }, data: { expiresAt: now },
        });
        await tx.secretaryInvitation.updateMany({
          where: { email: account.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: now },
        });
      });
    } catch (error) {
      if (isUniqueConflict(error, 'email')) throw new ConflictException('Этот адрес уже используется');
      throw error;
    }
    this.metrics.recovered.inc({ method: (row.details as { sessionId?: string }).sessionId ? 'mail' : 'backup' });
    void this.mail.sendTo(account.email, 'В Лига Лайв изменена почта',
      'Адрес входа изменён. Все прежние сессии завершены. Если это сделали не вы, обратитесь в поддержку Лига Лайв.');
    return { ok: true };
  }
}
