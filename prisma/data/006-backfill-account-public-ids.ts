import { PrismaClient } from '@prisma/client';
import { accountIdSerial } from '../../apps/api/src/auth/account-public-id';
import { AccountPublicIdIssuer } from '../../apps/api/src/auth/account-public-id-issuer';
import { accountIdDeadline, idMigrationDate } from '../../apps/api/src/auth/account-id-options';

const prisma = new PrismaClient();
const issuer = new AccountPublicIdIssuer(prisma);
const BATCH_SIZE = 200;
class ArgumentError extends Error {}

// Граница — время переключения регистрации. При повторном запуске передаём то же значение.
async function prepare(before: Date) {
  let after: string | undefined;
  let prepared = 0;
  for (;;) {
    const accounts = await prisma.account.findMany({
      where: { id: { gt: after }, createdAt: { lt: before }, publicId: null, idBackfill: null },
      select: { id: true }, orderBy: { id: 'asc' }, take: BATCH_SIZE,
    });
    if (!accounts.length) break;
    const result = await prisma.accountIdBackfill.createMany({
      data: accounts.map(({ id }) => ({ accountId: id, serial: accountIdSerial() })),
      skipDuplicates: true,
    });
    prepared += result.count;
    after = accounts[accounts.length - 1].id;
  }
  console.log(JSON.stringify({ prepared }));
}

async function finish() {
  const deadline = accountIdDeadline();
  if (!deadline || Date.parse(deadline) > Date.now()) {
    throw new ArgumentError('Для завершения переноса должен наступить объявленный срок ACCOUNT_ID_DEADLINE (UTC).');
  }
  let after: string | undefined;
  let processed = 0;
  let errors = 0;
  for (;;) {
    const plans = await prisma.accountIdBackfill.findMany({
      where: { accountId: { gt: after }, account: { publicId: null } },
      select: { accountId: true, serial: true, account: { select: { createdAt: true } } },
      orderBy: { accountId: 'asc' }, take: BATCH_SIZE,
    });
    if (!plans.length) break;
    for (const { accountId, serial, account } of plans) {
      try {
        if (await issuer.issueIfMissing(accountId, '000', account.createdAt, serial)) processed++;
      } catch {
        // Записи без ID останутся в плане следующего прогона. Не логируем персональные данные.
        errors++;
      }
    }
    after = plans[plans.length - 1].accountId;
  }
  console.log(JSON.stringify({ processed, errors, collisions: await issuer.collisionCount() }));
  if (errors) process.exitCode = 1;
}

async function main() {
  const [action, date, ...extra] = process.argv.slice(2);
  if (action === 'finish' && date === undefined) return finish();
  const cutoff = idMigrationDate(date);
  if (action === 'prepare' && cutoff && !extra.length && Date.parse(cutoff) <= Date.now()) {
    return prepare(new Date(cutoff));
  }
  throw new ArgumentError('Укажите prepare <граница переноса в UTC с Z> или finish');
}

main().catch((error: unknown) => {
  console.error(error instanceof ArgumentError ? error.message : 'Ошибка переноса ID.');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
