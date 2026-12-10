import { Prisma } from '@prisma/client';

/** Публикация турнира действует, пока организация активна. */
export const publicEventWhere = {
  publishedAt: { not: null },
  org: { isActive: true },
} satisfies Prisma.EventWhereInput;

export const publicEventWhereSql = Prisma.sql`e."publishedAt" IS NOT NULL AND o."isActive"`;
