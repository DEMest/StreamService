import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

// Чат и ручной редактор могут работать в разных процессах. Правки и удаление
// организации сериализуются на одной строке PostgreSQL.
export function inStudioOrg<T>(
  prisma: PrismaService, orgId: string, run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const [org] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Organization" WHERE id = ${orgId} AND "isActive" FOR NO KEY UPDATE
    `;
    if (!org) throw new NotFoundException('Организация не найдена');
    return run(tx);
  }, { timeout: 30_000, maxWait: 10_000 });
}
