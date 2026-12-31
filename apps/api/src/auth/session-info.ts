import { UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { ApiException } from '../common/api/api-error';
import { wantsBodyTokens } from './auth-response';

export type SessionInfo = {
  clientLabel?: string;
  verifiedUntil?: Date;
  deviceId?: string;
};

export const TRUST_DURATION = 30 * 24 * 60 * 60_000;
// Сеансы до появления списка устройств получили это значение и время миграции.
export const UNKNOWN_CLIENT = 'Устройство';

export function clientLabel(req: Request, app = wantsBodyTokens(req)) {
  const agent = req.headers['user-agent'] ?? '';
  const system = /Android/i.test(agent) ? 'Android' : /iPad|iPhone/i.test(agent) ? 'iOS'
    : /Windows/i.test(agent) ? 'Windows' : /Macintosh/i.test(agent) ? 'macOS' : /Linux/i.test(agent) ? 'Linux' : '';
  const browser = app ? 'Приложение' : /Edg[A-Za-z]*\//.test(agent) ? 'Edge'
    : /YaBrowser/.test(agent) ? 'Яндекс Браузер' : /Firefox|FxiOS/.test(agent) ? 'Firefox'
    : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : 'Браузер';
  return [browser, system].filter(Boolean).join(' · ');
}

export function updatedClientLabel(current: string, req: Request) {
  // При переносе старого refresh известен только тип клиента. X-Client нужен лишь при входе.
  if (current !== UNKNOWN_CLIENT && current !== 'Браузер' && current !== 'Приложение') return;
  const label = clientLabel(req, current === 'Приложение' || wantsBodyTokens(req));
  return label === current ? undefined : label;
}

export function assertVerification(required: boolean, until?: Date | null) {
  if (required && !until) throw new UnauthorizedException('Войдите заново с кодом из письма');
  if (until && until.getTime() <= Date.now()) {
    throw new ApiException(403, 'SESSION_CONFIRM_REQUIRED', 'Подтвердите вход заново');
  }
}

export function ended(): never {
  throw new UnauthorizedException('Сессия завершена. Войдите заново');
}

export async function assertLegacySessionAllowed(db: Prisma.TransactionClient, subject: string) {
  if (await db.authRollout.findFirst({ where: { name: { in: ['sessions', 'sessions:' + subject] } } })) ended();
}

// Вход, выход с других устройств и смена реквизитов сериализуются по одной
// записи. Сначала блокируем её, затем попытку входа, доверие и сессии.
export async function lockSessionOwner(tx: Prisma.TransactionClient, subject: string) {
  const [kind, id] = subject.split(':');
  if (kind === 'account') await tx.$executeRaw`SELECT 1 FROM "Account" WHERE id = ${id} FOR UPDATE`;
  if (kind === 'staff') await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${id} FOR UPDATE`;
  if (kind === 'org') await tx.$executeRaw`SELECT 1 FROM "Organization" WHERE id = ${id} FOR UPDATE`;
}
