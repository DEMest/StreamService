import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { eventData } from './studio-draft';
import type { StudioExecutorInputDto } from './studio-event.dto';
import { inStudioOrg } from './studio-transaction';

const LINK_TTL = 24 * 60 * 60 * 1000;

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

// Повторное назначение того же исполнителя не должно оживлять старый ключ.
// Источник на ковре остаётся выбранным до явного переключения организатором.
function revokeExecutorBridge(tx: Prisma.TransactionClient, eventId: string) {
  return tx.bridgeConnection.updateMany({
    where: { eventId, issuedBy: { not: null } },
    data: { tokenHash: null, codeHash: null, codeExpiresAt: null, issuedBy: null, importVersion: 0 },
  });
}

@Injectable()
export class StudioExecutorService {
  constructor(private readonly prisma: PrismaService) {}

  async invite(orgId: string, { nickname, eventId }: StudioExecutorInputDto) {
    if (!orgId) throw new UnauthorizedException('Сессия организации не найдена');
    const token = randomBytes(32).toString('base64url');
    const link = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    link.hash = new URLSearchParams({ executorInvitation: token, nickname }).toString();
    const expiresAt = new Date(Date.now() + LINK_TTL);
    const data = {
      executorAccountId: null, executorNickname: nickname, executorTokenHash: digest(token), executorExpiresAt: expiresAt,
    };
    const { id } = await inStudioOrg(this.prisma, orgId, async tx => {
      if (!eventId) {
        return tx.event.create({ data: { ...eventData({}), orgId, ...data }, select: { id: true } });
      }
      const updated = await tx.event.updateMany({ where: { id: eventId, orgId }, data });
      if (!updated.count) throw new NotFoundException('Турнир не найден');
      await revokeExecutorBridge(tx, eventId);
      return { id: eventId };
    });
    return { id, link: link.href, expiresAt: expiresAt.toISOString() };
  }

  async revoke(orgId: string, eventId: string) {
    if (!orgId) throw new UnauthorizedException('Сессия организации не найдена');
    await inStudioOrg(this.prisma, orgId, async tx => {
      const updated = await tx.event.updateMany({
        where: { id: eventId, orgId },
        data: { executorAccountId: null, executorNickname: null, executorTokenHash: null, executorExpiresAt: null },
      });
      if (!updated.count) throw new NotFoundException('Турнир не найден');
      await revokeExecutorBridge(tx, eventId);
    });
  }

  async accept(accountId: string, token: string) {
    // Погашение и назначение одной командой. При двух одновременных
    // переходах по ссылке только первый получит доступ.
    const [event] = await this.prisma.event.updateManyAndReturn({
      where: { executorTokenHash: digest(token), executorExpiresAt: { gt: new Date() }, org: { isActive: true } },
      data: { executorAccountId: accountId, executorTokenHash: null, executorExpiresAt: null },
      select: { id: true },
    });
    if (!event) throw new NotFoundException('Ссылка уже использована, отозвана или истекла. Попросите у организатора новую.');
    return event;
  }
}
