import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import type { Account, Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ApiException } from '../common/api/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueConflict } from '../prisma/unique-conflict';
import { assertCurrentConsent, LEGACY_ACCOUNT_DOMAIN, type AccountRequest } from './account-identity';
import { AccountPublicIdIssuer } from './account-public-id-issuer';
import { AccountService, checkPasswordSize, currentConsent, validateCountry } from './account.service';
import { makeGrant, readGrant } from './auth-grants';
import { digest, EmailCodesService, proof } from './email-codes.service';
import { VerifyCodeDto } from './email-login.dto';
import { currentSession } from './login-identity.service';
import type { OrganizationSecurityDto } from './auth.dto';
import type { StartOwnershipDto } from './ownership.dto';
import { ended, TRUST_DURATION } from './session-info';

type Db = Prisma.TransactionClient;
type Registration = { countryCode: string; displayName: string; passwordHash: string; consentVersion: string };

const select = {
  id: true, name: true, passwordHash: true, ownerAccountId: true, legacyLoginEnabled: true,
  ownerAccount: { select: { email: true, emailVerifiedAt: true } },
} satisfies Prisma.OrganizationSelect;
type Org = Prisma.OrganizationGetPayload<{ select: typeof select }>;

function action(org: Org, actor?: string): OrganizationSecurityDto['action'] {
  if (!org.legacyLoginEnabled) return 'protected';
  if (!org.ownerAccount || org.ownerAccount.email.endsWith(LEGACY_ACCOUNT_DOMAIN)) return 'bind';
  if (!org.ownerAccount.emailVerifiedAt) return 'verify-owner';
  return actor === org.ownerAccountId ? 'finish' : 'owner';
}

function stamp(org: Org, account?: Account) {
  return proof('owner', org.id, org.ownerAccountId, org.passwordHash, account?.id,
    account?.credentialVersion, account?.email, account?.passwordHash);
}

function unavailable(): never {
  throw new NotFoundException('Организация не найдена');
}

function changed(): never {
  throw new ConflictException('Данные изменились. Начните привязку заново');
}

function live(db: Db, orgId: string) {
  return db.stream.findFirst({
    where: { orgId, OR: [{ isLive: true }, { broadcasts: { some: { endedAt: null } } }] },
    select: { id: true },
  });
}

@Injectable()
export class OwnershipService {
  constructor(
    private readonly db: PrismaService,
    private readonly codes: EmailCodesService,
    private readonly accounts: AccountService,
    private readonly ids: AccountPublicIdIssuer,
  ) {}

  async state(req: AccountRequest): Promise<OrganizationSecurityDto | undefined> {
    const user = req.user!;
    if (user.role !== 'org_admin' || !user.orgId ||
        !await this.db.authRollout.findUnique({ where: { name: 'organizations' } })) return;
    const org = await this.db.organization.findUnique({ where: { id: user.orgId, isActive: true }, select });
    if (org) return { orgId: org.id, name: org.name, action: action(org, user.accountId) };
  }

  async invited(req: AccountRequest) {
    const account = req.accountSession?.account;
    if (!account?.emailVerifiedAt || account.email.endsWith(LEGACY_ACCOUNT_DOMAIN)) return;
    const invitation = await this.db.ownerInvitation.findFirst({
      where: { email: account.email, expiresAt: { gt: new Date() }, organization: { isActive: true, ownerAccountId: null } },
      select: { orgId: true },
    });
    return invitation ? true : undefined;
  }

  async status(req: AccountRequest, orgId: string) {
    await this.target(this.db, req, orgId);
    return { busy: !!await live(this.db, orgId) };
  }

  private async target(db: Db, req: AccountRequest, orgId: string) {
    const user = req.user!;
    if (user.role !== 'org_admin' || user.orgId !== orgId ||
        !await db.authRollout.findUnique({ where: { name: 'organizations' } })) unavailable();
    const org = await db.organization.findUnique({ where: { id: orgId, isActive: true }, select });
    if (!org) unavailable();
    const allowed = action(org, user.accountId);
    if (allowed !== 'bind' && allowed !== 'finish') {
      throw new ForbiddenException('Завершить переход может только назначенный владелец');
    }
    const sessionId = currentSession(user).id;
    const session = user.sessionId
      ? await db.accountSession.findUnique({
        where: { id: sessionId, accountId: org.ownerAccountId ?? '', orgId, expiresAt: { gt: new Date() } },
      })
      : await db.orgSession.findUnique({ where: { id: sessionId, orgId, expiresAt: { gt: new Date() } } });
    if (!session) ended();
    return { org, client: sessionId + ':' + orgId, assigned: allowed === 'finish' };
  }

  async start(req: AccountRequest, orgId: string, input: StartOwnershipDto) {
    const { org, assigned, client } = await this.target(this.db, req, orgId);
    if (!assigned && (!input.orgPassword || !await bcrypt.compare(input.orgPassword, org.passwordHash))) {
      throw new BadRequestException('Проверьте пароль организации');
    }
    const email = assigned ? org.ownerAccount!.email : input.email;
    if (!email || email.endsWith(LEGACY_ACCOUNT_DOMAIN)) throw new BadRequestException('Укажите личную почту');
    checkPasswordSize(input.password);
    if (input.registration && !assigned) {
      const { countryCode, displayName } = input.registration;
      validateCountry(countryCode);
      const { consentVersion } = currentConsent(input.registration);
      if (input.password.length < 8) throw new BadRequestException('Введите от 8 символов');
      if (await this.db.account.findUnique({ where: { email }, select: { id: true } })) {
        throw new ConflictException('Выберите существующий профиль или завершите регистрацию в профиле');
      }
      return this.codes.issue({
        purpose: 'owner', subject: 'org:' + orgId, client, email, credential: stamp(org),
        details: { countryCode, displayName, consentVersion, passwordHash: await bcrypt.hash(input.password, 10) },
      });
    }
    const account = await this.accounts.confirmPassword(email, input.password);
    if (assigned && org.ownerAccountId !== account.id) changed();
    assertCurrentConsent(account);
    return this.codes.issue({
      purpose: 'owner', subject: 'account:' + account.id, email, client, credential: stamp(org, account), details: {},
    });
  }

  private async register(email: string, registration: Registration) {
    const createdAt = new Date();
    const { countryCode, displayName, passwordHash, consentVersion } = registration;
    const consent = currentConsent({ consent: true, consentVersion });
    try {
      return await this.ids.issue(countryCode, createdAt, publicId => this.db.account.create({ data: {
        ...consent, email, passwordHash, publicId, createdAt, displayName,
        emailVerifiedAt: createdAt, emailLoginRequired: true,
      } }));
    } catch (error) {
      if (isUniqueConflict(error, 'email')) changed();
      throw error;
    }
  }

  async resend(req: AccountRequest, orgId: string, challengeId: string) {
    const { client } = await this.target(this.db, req, orgId);
    return this.codes.resend(challengeId, client, 'owner');
  }

  async verify(req: AccountRequest, orgId: string, input: VerifyCodeDto) {
    const { org, client } = await this.target(this.db, req, orgId);
    const row = await this.codes.consume(input.challengeId, input.code, client, 'owner');
    let account: Account;
    if (row.subject === 'org:' + org.id) {
      if (row.credential !== stamp(org)) changed();
      account = await this.register(row.email, row.details as Registration);
    } else {
      account = await this.db.account.findUnique({ where: { email: row.email } });
      if (!account || !account.emailVerifiedAt || row.credential !== stamp(org, account)) changed();
    }
    const grant = await makeGrant(this.db, {
      purpose: 'owner', client, credential: stamp(org, account), subject: 'account:' + account.id, details: { orgId },
    });
    return { ...grant, organization: org.name, displayName: account.displayName, busy: !!await live(this.db, orgId) };
  }

  async cancel(req: AccountRequest, orgId: string, token: string) {
    const { client } = await this.target(this.db, req, orgId);
    const where = { id: digest(token), purpose: 'owner', client: digest(client) };
    await this.db.$transaction([
      this.db.authGrant.deleteMany({ where }),
      this.db.emailChallenge.deleteMany({ where }),
    ]);
    return { ok: true };
  }

  async finish(req: AccountRequest, orgId: string, token: string) {
    if (req.user!.orgId !== orgId) unavailable();
    await this.db.$transaction(async tx => {
      // FOR UPDATE также сериализует вставки по внешним ключам Stream → Organization
      // и Broadcast → Stream. Проверяем эфир после получения всех блокировок.
      await tx.$executeRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
      const { org, client, assigned } = await this.target(tx, req, orgId);
      const grant = await readGrant(tx, token, 'owner', client);
      const accountId = grant.subject.slice('account:'.length);
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account?.emailVerifiedAt || grant.credential !== stamp(org, account)) changed();
      assertCurrentConsent(account);
      await tx.$executeRaw`SELECT id FROM "Stream" WHERE "orgId" = ${orgId} ORDER BY id FOR UPDATE`;
      if (await live(tx, orgId)) {
        throw new ApiException(409, 'BROADCAST_OPEN', 'Завершите эфир и запись, включая паузу, затем повторите');
      }
      // Пока ждали пульт, пользователь мог выйти или сменить контекст.
      // Завершаем именно тот вход, в котором он подтвердил привязку.
      if (!assigned) {
        const { id } = currentSession(req.user!);
        const where = { id, orgId, expiresAt: { gt: new Date() } };
        const actor = req.user!.sessionId
          ? await tx.accountSession.deleteMany({ where: { ...where, accountId: org.ownerAccountId! } })
          : await tx.orgSession.deleteMany({ where });
        if (!actor.count) ended();
      }
      const used = await tx.authGrant.deleteMany({ where: { id: grant.id, expiresAt: { gt: new Date() } } });
      if (!used.count) changed();
      const owner = await tx.account.updateMany({
        where: { id: accountId, credentialVersion: account.credentialVersion }, data: { emailLoginRequired: true },
      });
      if (!owner.count) changed();
      const closed = await tx.organization.updateMany({
        where: { id: orgId, isActive: true, legacyLoginEnabled: true, ownerAccountId: org.ownerAccountId },
        data: { ownerAccountId: account.id, legacyLoginEnabled: false },
      });
      if (!closed.count) changed();
      await tx.orgSession.deleteMany({ where: { orgId } });
      if (assigned) {
        const kept = await tx.accountSession.updateMany({
          where: { accountId, id: req.user!.sessionId, orgId, expiresAt: { gt: new Date() } },
          data: { verifiedUntil: new Date(Date.now() + TRUST_DURATION) },
        });
        if (!kept.count) ended();
      } else if (org.ownerAccountId) {
        await tx.accountSession.deleteMany({ where: { accountId: org.ownerAccountId, OR: [{ orgId }, { orgId: null }] } });
      }
      await tx.ownershipAudit.create({ data: { orgId, accountId, action: 'link', result: 'completed' } });
    });
    return { ok: true };
  }
}
