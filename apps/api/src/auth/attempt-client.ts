import { BadRequestException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { accessCookieOpts, wantsBodyTokens } from './auth-response';
import { secretToken } from './email-codes.service';

const CLIENT_COOKIE = 'email_attempt';

export function beginAttempt(req: Request) {
  const app = wantsBodyTokens(req);
  const key = secretToken();
  return {
    client: (app ? 'app:' : 'web:') + key,
    bind(res: Response) {
      if (!app) res.cookie(CLIENT_COOKIE, key, { ...accessCookieOpts(), maxAge: 15 * 60_000 });
      return app ? { clientKey: key } : {};
    },
  };
}

export function attemptClient(req: Request, key?: string) {
  const app = wantsBodyTokens(req);
  const nonce = app ? key : req.cookies?.[CLIENT_COOKIE];
  if (!nonce || (!app && key)) throw new BadRequestException('Повторите вход с этого устройства');
  return (app ? 'app:' : 'web:') + nonce;
}

export function clearAttempt(res: Response) {
  res.clearCookie(CLIENT_COOKIE, { ...accessCookieOpts(), maxAge: undefined });
}
