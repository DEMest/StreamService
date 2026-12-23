import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const login = process.env.SUPERADMIN_LOGIN;
  if (!login?.trim()) throw new Error('Для привязки задайте SUPERADMIN_LOGIN');

  // Проверка роли и запись происходят под одной блокировкой. Повторный запуск
  // не меняет владельца даже при одновременном запуске с другим логином.
  const created = await prisma.$executeRaw`
    INSERT INTO "MainAdminIdentity" ("userId")
    SELECT id FROM "User" WHERE login = ${login} AND role = 'superadmin' FOR UPDATE
    ON CONFLICT ("staffId") DO NOTHING
  `;
  if (created === 1) {
    console.log('Служебный ID закреплён за главным администратором.');
  } else if (await prisma.mainAdminIdentity.count()) {
    console.log('Служебный ID уже закреплён. Прежняя привязка сохранена.');
  } else {
    throw new Error('Суперадминистратор с указанным логином не найден. Служебный ID остаётся в резерве.');
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Ошибка привязки служебного ID');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
