import { CanActivate, ExecutionContext, HttpStatus, Injectable, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import { ApiException } from '../common/api/api-error';
import { version } from '../common/legal-version.json';
import type { AccountSessionRecord } from './account-sessions.service';
import type { JwtPayload } from './auth.service';
import { LEGACY_ACCOUNT_DOMAIN } from './legacy-account';

export { LEGACY_ACCOUNT_DOMAIN };

export interface AccountRequest extends Request {
  user?: JwtPayload;
  accountSession?: AccountSessionRecord;
}

export const CurrentAccountId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest<AccountRequest>().accountSession!.accountId;
});

/** После JwtAuthGuard проверяет допуск к возможностям аккаунта в обоих контекстах. */
@Injectable()
export class AccountGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    assertCurrentConsent(requireAccountSession(ctx.switchToHttp().getRequest<AccountRequest>()).account);
    return true;
  }
}

export function requireAccountSession(req: AccountRequest): AccountSessionRecord {
  if (!req.accountSession) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'ACCOUNT_REQUIRED', 'Войдите в личный аккаунт');
  }
  return req.accountSession;
}

export function verifiedAccount(req: AccountRequest) {
  const { account } = requireAccountSession(req);
  assertCurrentConsent(account);
  if (!account.emailVerifiedAt || account.email.toLowerCase().endsWith(LEGACY_ACCOUNT_DOMAIN)) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'EMAIL_VERIFICATION_REQUIRED', 'Подтвердите адрес электронной почты');
  }
  return account;
}

export function assertCurrentConsent(account: { consentAt: Date | null; consentVersion: string | null }): void {
  if (needsConsent(account)) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'CONSENT_REQUIRED', 'Подтвердите актуальную редакцию документов');
  }
}

export function needsConsent(account: { consentAt: Date | null; consentVersion: string | null }): boolean {
  return !account.consentAt || account.consentVersion !== version;
}
