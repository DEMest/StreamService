import { CanActivate, ExecutionContext, ForbiddenException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { bearerFromAuthorization } from '../auth/access-token';
import { assertCurrentConsent, requireAccountSession, type AccountRequest } from '../auth/account-identity';
import { ApiException } from '../common/api/api-error';

export function secretaryAccount(req: AccountRequest) {
  const { account } = requireAccountSession(req);
  assertCurrentConsent(account);
  if (!account.emailVerifiedAt) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'EMAIL_VERIFICATION_REQUIRED', 'Подтвердите адрес электронной почты');
  }
  return account;
}

export type SecretaryActor = { orgId?: string; accountId?: string; actorId: string };

export const secretarySelect = {
  secretaryProfile: true, secretaryStartedAt: true, org: { select: { secretaryUntil: true } },
} as const;

export function secretaryEnabled(event: {
  secretaryProfile: string | null;
  secretaryStartedAt: Date | null;
  org: { secretaryUntil: Date | null };
}): boolean {
  return event.secretaryProfile === 'greco-roman-v1'
    && (!!event.secretaryStartedAt || (event.org.secretaryUntil?.getTime() ?? 0) > Date.now());
}

@Injectable()
export class SecretaryOriginGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (bearerFromAuthorization(req.headers.authorization)) return true;
    const allowed = [process.env.SITE_URL, ...(process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(',')];
    if (!req.headers.origin || !allowed.some(url => url?.trim().replace(/\/$/, '') === req.headers.origin)) {
      throw new ForbiddenException('Откройте пульт на сайте организации');
    }
    return true;
  }
}
