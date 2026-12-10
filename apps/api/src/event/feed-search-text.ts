import { Prisma } from '@prisma/client';

export function foldFeedText(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(${value} COLLATE "und-x-icu")`;
}
