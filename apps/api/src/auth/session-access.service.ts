import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSessionsService } from './account-sessions.service';
import type { JwtPayload } from './auth.service';
import { assertLegacySessionAllowed, assertVerification, ended } from './session-info';

@Injectable()
export class SessionAccessService {
  constructor(private readonly db: PrismaService, private readonly accounts: AccountSessionsService) {}

  // Одинаковая проверка на каждой реплике для HTTP и открытых соединений.
  async check(payload: JwtPayload) {
    if (payload.type === 'refresh') ended();
    if (payload.accountId || payload.sessionId || payload.role === 'account') {
      const session = await this.accounts.access(payload);
      if (this.stale(session)) await this.db.accountSession.updateMany(this.touch(session.id));
      return session;
    }

    if (payload.role === 'org_admin') {
      if (!payload.orgId) ended();
      const org = { id: payload.orgId, isActive: true, legacyLoginEnabled: true, slug: payload.orgSlug };
      if (payload.orgSessionId) {
        const session = await this.db.orgSession.findUnique({
          where: { id: payload.orgSessionId, orgId: payload.sub, org, expiresAt: { gt: new Date() } },
        });
        if (!session) ended();
        if (this.stale(session)) await this.db.orgSession.updateMany(this.touch(session.id));
      } else {
        await assertLegacySessionAllowed(this.db, 'org:' + payload.sub);
        if (!await this.db.organization.findUnique({ where: org, select: { id: true } })) ended();
      }
      return;
    }

    const user = { id: payload.sub, role: payload.role };
    if (payload.staffSessionId) {
      const session = await this.db.staffSession.findUnique({
        where: { id: payload.staffSessionId, user, expiresAt: { gt: new Date() } },
        include: { user: { select: { emailLoginRequired: true } } },
      });
      if (!session) ended();
      assertVerification(session.user.emailLoginRequired, session.verifiedUntil);
      if (this.stale(session)) await this.db.staffSession.updateMany(this.touch(session.id));
    } else {
      await assertLegacySessionAllowed(this.db, 'staff:' + payload.sub);
      const current = await this.db.user.findUnique({ where: user, select: { emailLoginRequired: true } });
      if (!current || current.emailLoginRequired) ended();
    }
  }

  private stale(row: { lastSeenAt: Date }) {
    return row.lastSeenAt.getTime() < Date.now() - 5 * 60_000;
  }

  private touch(id: string) {
    return { where: { id }, data: { lastSeenAt: new Date() } };
  }
}
