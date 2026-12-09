import type { Prisma } from '@prisma/client';

/** Публикация турнира действует, пока организация активна. */
export const publicEventWhere = {
  publishedAt: { not: null },
  org: { isActive: true },
} satisfies Prisma.EventWhereInput;
