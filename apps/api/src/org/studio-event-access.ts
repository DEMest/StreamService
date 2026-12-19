import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { bearerFromAuthorization } from '../auth/access-token';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { PrismaService } from '../prisma/prisma.service';

export type StudioScope = { orgId: string } | { executorAccountId: string };
export type ParticipantAccess = EventAccess & { eventId?: string };
export type EventAccess = { orgId: string; delegated: boolean; executorAccountId?: string };

export function executorFilter(accountId?: string, requireAssignment = false) {
  if (accountId === undefined) return {};
  return { executors: { some: {
    executor: { accountId },
    ...(requireAssignment && { canAssignSecretaries: true }),
  } } };
}

@Injectable()
export class StudioEventAccess {
  constructor(private readonly prisma: PrismaService) {}

  scope(req: AccountRequest): StudioScope {
    if (req.user?.role === 'account') return { executorAccountId: verifiedAccount(req).id };
    if (req.user?.role !== 'org_admin' || !req.user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
    return { orgId: req.user.orgId };
  }

  async forParticipant(req: AccountRequest, eventId?: string): Promise<ParticipantAccess> {
    const access = await this.resolve(req, eventId);
    return { ...access, eventId };
  }

  // Доступ исполнителя действует только в личном контексте. Владелец другой
  // организации не может использовать её сессию для входа в чужой турнир.
  async resolve(req: AccountRequest, eventId?: string): Promise<EventAccess> {
    const scope = this.scope(req);
    if ('orgId' in scope) return { ...scope, delegated: false };
    if (!eventId) throw new NotFoundException('Турнир не найден');
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, ...executorFilter(scope.executorAccountId), org: { isActive: true } }, select: { orgId: true },
    });
    if (!event) throw new NotFoundException('Турнир не найден');
    return { ...scope, orgId: event.orgId, delegated: true };
  }
}

@Injectable()
export class StudioOriginGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.method === 'GET' || bearerFromAuthorization(req.headers.authorization)) return true;
    const allowed = [process.env.SITE_URL, ...(process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(',')];
    if (!req.headers.origin || !allowed.some(url => url?.trim().replace(/\/$/, '') === req.headers.origin)) {
      throw new ForbiddenException('Откройте Студию на сайте');
    }
    return true;
  }
}
