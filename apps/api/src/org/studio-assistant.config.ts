import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { testAccess } from './studio-test-shop';

export function studioAssistantConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

export async function assistantStatus(db: Prisma.TransactionClient, orgId: string) {
  const org = await db.organization.findUnique({
    where: { id: orgId, isActive: true }, select: { studioAssistantEnabled: true },
  });
  if (!org) throw new NotFoundException('Организация не найдена');
  return { enabled: studioAssistantConfigured() && (org.studioAssistantEnabled || !!testAccess(orgId, 'assistant')) };
}

export async function requireAssistant(db: Prisma.TransactionClient, orgId: string) {
  if (!(await assistantStatus(db, orgId)).enabled) {
    throw new ForbiddenException('Помощник не подключён для этой организации');
  }
}
