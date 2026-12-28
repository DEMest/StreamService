import { randomBytes } from 'node:crypto';
import type { Account, Prisma } from '@prisma/client';
import { proof } from './email-codes.service';

export function hashCode(accountId: string, input: string) {
  return proof('backup', accountId, input.replace(/[\s-]/g, '').toUpperCase());
}

export async function replaceCodes(tx: Prisma.TransactionClient, accountId: string) {
  const recoveryCodes = Array.from({ length: 8 }, () =>
    randomBytes(12).toString('hex').toUpperCase().match(/.{4}/g)!.join('-'));
  await tx.recoveryCode.deleteMany({ where: { accountId } });
  await tx.recoveryCode.createMany({
    data: recoveryCodes.map(code => ({ accountId, codeHash: hashCode(accountId, code) })),
  });
  return recoveryCodes;
}

// Два одновременных входа не должны показать два разных набора.
export async function firstCodes(
  tx: Prisma.TransactionClient,
  account: Pick<Account, 'id' | 'credentialVersion' | 'codesIssuedAt' | 'emailLoginRequired'>,
) {
  if (account.codesIssuedAt || !account.emailLoginRequired) return;
  const updated = await tx.account.updateMany({
    where: { id: account.id, credentialVersion: account.credentialVersion, codesIssuedAt: null },
    data: { codesIssuedAt: new Date() },
  });
  if (updated.count) return replaceCodes(tx, account.id);
}
