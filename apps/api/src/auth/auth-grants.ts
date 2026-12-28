import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { digest, secretToken } from './email-codes.service';

type Purpose = 'recovery' | 'owner';

export async function makeGrant(
  tx: Prisma.TransactionClient,
  input: { subject: string; client: string; purpose: Purpose; credential: string; details: Prisma.InputJsonObject },
) {
  const grant = secretToken();
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await tx.authGrant.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await tx.authGrant.create({ data: { ...input, client: digest(input.client), id: digest(grant), expiresAt } });
  return { grant, expiresAt: expiresAt.toISOString() };
}

export async function readGrant(db: Prisma.TransactionClient, grant: string, purpose: Purpose, client: string) {
  const row = await db.authGrant.findUnique({ where: {
    id: digest(grant), purpose, client: digest(client), expiresAt: { gt: new Date(Date.now()) },
  } });
  if (!row) throw new BadRequestException('Повторите подтверждение');
  return row;
}

export async function revokeAccountAccess(tx: Prisma.TransactionClient, accountId: string) {
  const subject = 'account:' + accountId;
  await tx.accountSession.deleteMany({ where: { accountId } });
  await tx.trustedDevice.deleteMany({ where: { subject } });
  await tx.emailChallenge.deleteMany({ where: { subject } });
  await tx.authGrant.deleteMany({ where: { subject } });
}
