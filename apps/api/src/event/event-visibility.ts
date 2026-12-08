import type { Prisma } from '@prisma/client';

/** Черновой турнир закрыт и для прямых публичных запросов. */
export const publishedEventWhere = {
  publishedAt: { not: null },
} satisfies Prisma.EventWhereInput;
