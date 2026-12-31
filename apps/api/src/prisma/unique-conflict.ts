import { Prisma } from '@prisma/client';

export function isUniqueConflict(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
  const target = error.meta?.target;
  return Array.isArray(target) && target.length === 1 && target[0] === field;
}
