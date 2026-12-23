import { PrismaClient } from '@prisma/client';
import { accountIdSerial } from '../../apps/api/src/auth/account-public-id';
import { AccountPublicIdIssuer } from '../../apps/api/src/auth/account-public-id-issuer';
import { backfillCountry } from '../../apps/api/src/auth/legacy-account';

const prisma = new PrismaClient();
const issuer = new AccountPublicIdIssuer(prisma);
const BATCH_SIZE = 200;
class ArgumentError extends Error {}

// Date.parse сам по себе допускает несуществующие дни февраля и «0Z».
function idMigrationDate(raw: string | undefined): Date | undefined {
  if (!raw || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(raw)) return;
  const date = new Date(raw);
  if (Number.isFinite(date.getTime()) && date.toISOString() === raw.replace(/(:\d\d)Z$/, '$1.000Z')) {
    return date;
  }
}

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
  let after: string | undefined;
  let processed = 0;
  let errors = 0;
  for (;;) {
    const plans = await prisma.accountIdBackfill.findMany({
      where: { accountId: { gt: after }, account: { publicId: null } },
      select: { accountId: true, serial: true, account: { select: { createdAt: true, email: true } } },
      orderBy: { accountId: 'asc' }, take: BATCH_SIZE,
    });
    if (!plans.length) break;
    for (const { accountId, serial, account } of plans) {
      try {
        if (await issuer.issueIfMissing(accountId, backfillCountry(account.email), account.createdAt, serial)) processed++;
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
  if (action === 'prepare' && cutoff && !extra.length && cutoff.getTime() <= Date.now()) {
    return prepare(cutoff);
  }
  throw new ArgumentError('Укажите prepare <граница переноса в UTC с Z> или finish');
}

main().catch((error: unknown) => {
  console.error(error instanceof ArgumentError ? error.message : 'Ошибка переноса ID.');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
