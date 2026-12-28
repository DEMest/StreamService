import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { wantsBodyTokens } from './auth-response';
import { AuthService, JwtPayload, Principal } from './auth.service';
import { digest, proof } from './email-codes.service';

export const MAIN_EMAIL = 'info@liga-live.ru';

export function currentSession(payload: JwtPayload) {
  const subject = (payload.accountId ? 'account:' : payload.role === 'org_admin' ? 'org:' : 'staff:') + payload.sub;
  const id = payload.sessionId || payload.staffSessionId || payload.orgSessionId;
  if (!id) throw new UnauthorizedException('Обновите сессию');
  return { subject, id };
}

export function deviceCookie(subject: string) {
  return 'trusted_' + digest(subject).slice(0, 20);
}

export function deviceHash(req: Request, token: string) {
  return digest((wantsBodyTokens(req) ? 'app:' : 'web:') + token);
}

@Injectable()
export class LoginIdentityService {
  constructor(private readonly auth: AuthService, private readonly db: PrismaService) {}

  async read(subject: string, db: Prisma.TransactionClient = this.db): Promise<Principal> {
    const [kind, id] = subject.split(':');
    if (kind === 'staff') {
      const record = await db.user.findUnique({ where: { id } });
      if (record) return { kind, record };
    }
    if (kind === 'account') {
      const record = await db.account.findUnique({ where: { id } });
      if (record) return { kind, record };
    }
    throw new UnauthorizedException('Повторите вход');
  }

  async identity(principal: Principal, db: Prisma.TransactionClient = this.db) {
    if (principal.kind === 'org') throw new UnauthorizedException('Повторите вход');
    const { id, email, emailVerifiedAt, passwordHash } = principal.record;
    const role = principal.kind === 'staff' ? principal.record.role : 'account';
    const main = role === 'superadmin' && await this.auth.staffId(id, db);
    const target = main ? MAIN_EMAIL : (emailVerifiedAt && email);
    if (!target) throw new ServiceUnavailableException('Адрес для входа ещё не подтверждён');
    const subject = principal.kind + ':' + id;
    const version = principal.kind === 'account' ? principal.record.credentialVersion : null;
    return {
      subject, email: target, canTrust: role !== 'superadmin',
      credential: proof('login', subject, passwordHash, target, role, version, emailVerifiedAt),
    };
  }
}
