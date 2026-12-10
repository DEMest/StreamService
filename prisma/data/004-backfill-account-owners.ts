import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const LEGACY_DOMAIN = '@legacy.local';

async function backfill(): Promise<void> {
  const orgs = await prisma.organization.findMany({
    where: { ownerAccountId: null },
    select: { id: true },
  });
  let linked = 0;
  for (const { id } of orgs) {
    await prisma.$transaction(async (tx) => {
      const [org] = await tx.$queryRaw<{ slug: string; name: string; passwordHash: string }[]>`
        SELECT "slug", "name", "passwordHash" FROM "Organization"
        WHERE id = ${id} AND "ownerAccountId" IS NULL FOR UPDATE
      `;
      if (!org) return;
      const owner = await tx.account.create({
        data: {
          email: `${org.slug.toLowerCase()}${LEGACY_DOMAIN}`,
          displayName: org.name,
          passwordHash: org.passwordHash,
        },
      });
      await tx.organization.update({ where: { id }, data: { ownerAccountId: owner.id } });
      linked++;
    });
  }
  console.log(`Организации с добавленным владельцем: ${linked}`);
}

async function assign(slug: string, rawEmail: string): Promise<void> {
  const email = rawEmail.trim().toLowerCase();
  if (email.endsWith(LEGACY_DOMAIN)) throw new Error('Владелец должен подтвердить реальный адрес');
  const account = await prisma.account.findUnique({
    where: { email },
    select: { id: true, emailVerifiedAt: true },
  });
  if (!account?.emailVerifiedAt) throw new Error('Аккаунт с подтверждённым адресом не найден');
  const updated = await prisma.organization.updateMany({
    where: {
      slug,
      OR: [
        { ownerAccountId: null },
        { ownerAccountId: account.id },
        { ownerAccount: { email: { endsWith: LEGACY_DOMAIN } } },
      ],
    },
    data: { ownerAccountId: account.id },
  });
  if (updated.count !== 1) throw new Error('Организация не найдена или у неё уже есть другой владелец');
  console.log('Владелец организации назначен');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.length) return backfill();
  if (args.length === 3 && args[0] === 'assign') return assign(args[1], args[2]);
  throw new Error('Использование: 004-backfill-account-owners.ts [assign <slug> <email>]');
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Не удалось назначить владельцев');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
