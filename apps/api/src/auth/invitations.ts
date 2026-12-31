import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { LEGACY_ACCOUNT_DOMAIN } from './account-identity';

export const personalAccount = {
  emailVerifiedAt: { not: null },
  NOT: { email: { endsWith: LEGACY_ACCOUNT_DOMAIN, mode: 'insensitive' } },
} satisfies Prisma.AccountWhereInput;

export const publicAccount = { ...personalAccount, publicProfile: true } satisfies Prisma.AccountWhereInput;

// Останавливаем выдачу, оставляя организаторам отзыв, а получателям отказ и выход.
export function requireInvitations() {
  if (process.env.ACCOUNT_INVITATIONS_PAUSED === 'true') {
    throw new ServiceUnavailableException('Приглашения временно приостановлены. Повторите позже.');
  }
}
