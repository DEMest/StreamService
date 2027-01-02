import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { version } from '../common/legal-version.json';
import { PrismaService } from '../prisma/prisma.service';
import { assertCurrentConsent, LEGACY_ACCOUNT_DOMAIN, needsConsent } from './account-identity';
import type { AccountStateDto } from './account.dto';
import { assertVerification, SessionInfo } from './session-info';
import type { JwtPayload } from './auth.service';

const ACCESS_TTL = '1h';
const REFRESH_DAYS = 90;
const REFRESH_TTL = `${REFRESH_DAYS}d`;
const REFRESH_MAX_AGE_MS = REFRESH_DAYS * 24 * 60 * 60 * 1000;

const accountSelect = {
  id: true,
  publicId: true,
  email: true,
  emailVerifiedAt: true,
  emailLoginRequired: true,
  credentialVersion: true,
  consentAt: true,
  consentVersion: true,
  preferredOrgId: true,
  contextSelected: true,
  studioAccess: {
    where: { org: { isActive: true } },
    select: { org: { select: { id: true, name: true, slug: true } }, _count: { select: { events: true, streams: true } } },
  },
  organizations: {
    where: { isActive: true },
    select: { id: true, slug: true, name: true, legacyLoginEnabled: true },
    orderBy: { slug: 'asc' },
  },
} satisfies Prisma.AccountSelect;

type SessionAccount = Prisma.AccountGetPayload<{ select: typeof accountSelect }>;
const sessionInclude = { account: { select: accountSelect } } satisfies Prisma.AccountSessionInclude;
export type AccountSessionRecord = Prisma.AccountSessionGetPayload<{ include: typeof sessionInclude }>;

export function accountState(account: SessionAccount): AccountStateDto {
  const preferred = account.preferredOrgId;
  const technical = account.email.toLowerCase().endsWith(LEGACY_ACCOUNT_DOMAIN);
  return {
    id: account.id,
    ...(technical && { technical: true }),
    ...(account.emailVerifiedAt && !account.publicId && !technical && { needsPublicId: true }),
    ...(account.studioAccess.some(row => row._count.events) && { hasDelegatedEvents: true }),
    ...(account.studioAccess.some(row => row._count.streams) && { hasDelegatedStreams: true }),
    needsConsent: needsConsent(account),
    consentVersion: version,
    needsContextSelection: account.organizations.length > 0 &&
      (!account.contextSelected || (!!preferred && !account.organizations.some((org) => org.id === preferred))),
    organizations: account.organizations.map(({ id, slug, name }) => ({ id, slug, name })),
  };
}

function activeContext(account: SessionAccount, orgId: string | null) {
  return needsConsent(account) ? undefined : account.organizations.find((org) => org.id === orgId);
}

@Injectable()
export class AccountSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async open(
    accountId: string, credentialVersion: number, info: SessionInfo = {}, db: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await db.account.findUniqueOrThrow({
      where: { id: accountId },
      select: accountSelect,
    });
    if (credentialVersion !== account.credentialVersion || !this.canAuthenticate(account)) {
      throw new UnauthorizedException('Войдите заново');
    }
    assertVerification(account.emailLoginRequired, info.verifiedUntil);
    await db.accountSession.deleteMany({ where: { accountId, expiresAt: { lte: new Date() } } });
    const data = await db.accountSession.create({
      data: {
        ...info,
        id: randomUUID(),
        accountId,
        credentialVersion,
        refreshNonce: randomUUID(),
        expiresAt: new Date(Date.now() + REFRESH_MAX_AGE_MS),
        orgId: activeContext(account, account.preferredOrgId)?.id ?? null,
      },
    });
    return this.sessionTokens({ ...data, account });
  }

  private canAuthenticate(account: SessionAccount): boolean {
    return account.email.endsWith(LEGACY_ACCOUNT_DOMAIN)
      ? account.organizations.some(org => org.legacyLoginEnabled)
      : !!account.emailVerifiedAt;
  }

  private async load(payload: JwtPayload): Promise<AccountSessionRecord> {
    if (!payload.sessionId || payload.accountId !== payload.sub) {
      throw new UnauthorizedException('Недействительная сессия аккаунта');
    }
    const session = await this.prisma.accountSession.findUnique({
      where: { id: payload.sessionId },
      include: sessionInclude,
    });
    if (!session || session.accountId !== payload.accountId || session.expiresAt <= new Date() ||
        session.credentialVersion !== session.account.credentialVersion || !this.canAuthenticate(session.account)) {
      throw new UnauthorizedException('Сессия аккаунта завершена');
    }
    assertVerification(session.account.emailLoginRequired, session.verifiedUntil);
    return session;
  }

  async access(payload: JwtPayload): Promise<AccountSessionRecord> {
    const session = await this.load(payload);
    const org = activeContext(session.account, session.orgId);
    if (payload.role !== (org ? 'org_admin' : 'account') || payload.orgId !== org?.id || payload.orgSlug !== org?.slug) {
      throw new UnauthorizedException('Контекст сессии изменился');
    }
    return session;
  }

  async refresh(payload: JwtPayload, requestId?: string) {
    const session = await this.load(payload);
    if (!payload.jti) throw new UnauthorizedException('Недействительный токен обновления');
    // Привязываем результат к конкретному запросу, не сохраняя старый JWT.
    const refreshNonce = requestId
      ? createHash('sha256').update(JSON.stringify([session.id, payload.jti, requestId])).digest('base64url')
      : randomUUID();
    const recover = (current: AccountSessionRecord) => {
      // expiresAt назначается при ротации. Повтор не продлевает срок сессии.
      const rotatedAt = current.expiresAt.getTime() - REFRESH_MAX_AGE_MS;
      if (requestId && current.refreshNonce === refreshNonce && Date.now() - rotatedAt < 10 * 60_000) {
        return this.sessionTokens(current);
      }
      throw new UnauthorizedException('Недействительный токен обновления');
    };
    if (session.refreshNonce !== payload.jti) return recover(session);
    const data = { refreshNonce, expiresAt: new Date(Date.now() + REFRESH_MAX_AGE_MS) };
    const tokens = await this.sessionTokens({ ...session, ...data });
    const updated = await this.prisma.accountSession.updateMany({
      where: { id: session.id, refreshNonce: payload.jti },
      data,
    });
    if (updated.count !== 1) return recover(await this.load(payload));
    return tokens;
  }

  async revoke(payload: JwtPayload): Promise<void> {
    if (payload.type !== 'refresh' || !payload.sessionId || payload.accountId !== payload.sub) return;
    await this.prisma.accountSession.deleteMany({ where: { id: payload.sessionId, accountId: payload.sub } });
  }

  async selectContext(session: AccountSessionRecord, orgId: string | null) {
    assertCurrentConsent(session.account);
    const selected = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.account.updateMany({
        where: { id: session.accountId, credentialVersion: session.credentialVersion },
        data: { preferredOrgId: orgId, contextSelected: true },
      });
      if (updated.count !== 1) throw new UnauthorizedException('Сессия аккаунта завершена');
      if (orgId !== null && !await tx.organization.findFirst({
        where: { id: orgId, ownerAccountId: session.accountId, isActive: true },
        select: { id: true },
      })) {
        throw new NotFoundException('Организация не найдена');
      }
      const changed = await tx.accountSession.updateMany({
        where: { id: session.id, expiresAt: { gt: new Date() } },
        data: { orgId },
      });
      if (changed.count !== 1) throw new UnauthorizedException('Сессия аккаунта завершена');
      return tx.accountSession.findUniqueOrThrow({ where: { id: session.id }, include: sessionInclude });
    });
    return this.accessResult(selected);
  }

  private async accessResult(session: AccountSessionRecord) {
    const org = activeContext(session.account, session.orgId);
    const claims: JwtPayload = {
      accountId: session.accountId,
      sub: session.accountId,
      sessionId: session.id,
      type: 'access',
      role: org ? 'org_admin' : 'account',
      ...(org && { orgId: org.id, orgSlug: org.slug }),
    };
    return {
      accessToken: await this.jwt.signAsync(claims, { expiresIn: ACCESS_TTL }),
      role: claims.role,
      orgId: claims.orgId,
      login: session.account.email,
      account: accountState(session.account),
    };
  }

  private async sessionTokens(session: AccountSessionRecord) {
    const result = await this.accessResult(session);
    const refresh: JwtPayload = {
      sub: session.accountId,
      accountId: session.accountId,
      sessionId: session.id,
      jti: session.refreshNonce,
      type: 'refresh',
      role: 'account',
    };
    return {
      ...result,
      refreshToken: await this.jwt.signAsync(refresh, { expiresIn: REFRESH_TTL }),
    };
  }
}
