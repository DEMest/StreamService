import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSessionsService } from './account-sessions.service';
import type { JwtPayload } from './auth.service';
import { assertLegacySessionAllowed, assertVerification, ended, updatedClientLabel } from './session-info';

@Injectable()
export class SessionAccessService {
  constructor(private readonly db: PrismaService, private readonly accounts: AccountSessionsService) {}

  // Одинаковая проверка на каждой реплике для HTTP и открытых соединений.
  async check(payload: JwtPayload, req?: Request) {
    if (payload.type === 'refresh') ended();
    if (payload.accountId || payload.sessionId || payload.role === 'account') {
      const session = await this.accounts.access(payload);
      const update = this.touch(session, req);
      if (update) await this.db.accountSession.updateMany(update);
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
        const update = this.touch(session, req);
        if (update) await this.db.orgSession.updateMany(update);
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
      const update = this.touch(session, req);
      if (update) await this.db.staffSession.updateMany(update);
    } else {
      await assertLegacySessionAllowed(this.db, 'staff:' + payload.sub);
      const current = await this.db.user.findUnique({ where: user, select: { emailLoginRequired: true } });
      if (!current || current.emailLoginRequired) ended();
    }
  }

  private touch(row: { id: string; clientLabel: string; lastSeenAt: Date }, req?: Request) {
    // Первый запрос уточняет подпись сразу. Параллельные запросы её уже не заменят.
    const label = req && updatedClientLabel(row.clientLabel, req);
    if (!label && row.lastSeenAt.getTime() >= Date.now() - 5 * 60_000) return;
    return {
      where: { id: row.id, clientLabel: label ? row.clientLabel : undefined },
      data: { lastSeenAt: new Date(), clientLabel: label },
    };
  }
}
