import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.service';
import { assistantStatus, requireAssistant } from '../org/studio-assistant.config';
import { inStudioOrg } from '../org/studio-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { executorChatAccess, executorChatWhere, recheckExecutorChat, type ExecutorChatKey } from './executor-chat-access';
import {
  CreateStudioChatSessionDto, DeleteStudioChatSessionQueryDto, ExecutorChatStatusDto,
  StudioChatDto, StudioChatInputDto, StudioChatSessionDto,
} from './studio-chat.dto';
import { checkOrg, StudioChatService } from './studio-chat.service';

@Injectable()
export class ExecutorChatService {
  constructor(private readonly prisma: PrismaService, private readonly studio: StudioChatService) {}

  async status(accountId: string, eventId: string): Promise<ExecutorChatStatusDto> {
    const { orgId, executorId, title, editable } = await executorChatAccess(this.prisma, { accountId, eventId });
    const { enabled, validUntil, answerLimit, answersRemaining } = await assistantStatus(this.prisma, orgId);
    return { orgId, executorId, accountId, eventId, title, editable, enabled, validUntil, answerLimit, answersRemaining };
  }

  async list(key: ExecutorChatKey): Promise<StudioChatSessionDto[]> {
    const access = await executorChatAccess(this.prisma, key);
    await requireAssistant(this.prisma, access.orgId);
    const rows = await this.prisma.studioExecutorChat.findMany({
      where: executorChatWhere(access),
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, name: true, version: true, updatedAt: true },
    });
    return rows.map(({ id, name, version, updatedAt }) => ({
      id, version, name: name || 'Новый диалог', updatedAt: updatedAt.toISOString(),
      eventId: access.eventId, title: access.title,
    }));
  }

  async create(key: ExecutorChatKey, input: CreateStudioChatSessionDto): Promise<StudioChatDto> {
    const access = await executorChatAccess(this.prisma, key);
    const { orgId, executorId, eventId } = access;
    checkOrg(orgId, input.expectedOrgId);
    if (input.streamId) throw new BadRequestException('Чат исполнителя привязан к турниру');
    if (input.eventId !== eventId) throw new ConflictException('Откройте чат нужного турнира.');
    return inStudioOrg(this.prisma, orgId, async tx => {
      const { title } = await recheckExecutorChat(tx, access);
      await requireAssistant(tx, orgId);
      const session = await tx.studioExecutorChat.create({
        data: { executorId, eventId }, select: { id: true, version: true },
      });
      return { orgId, sessionId: session.id, version: session.version, messages: [], eventId, title };
    });
  }

  async read(key: ExecutorChatKey, id: string) {
    const access = await executorChatAccess(this.prisma, key);
    return this.studio.chat(access.orgId, id, access);
  }

  async send(key: ExecutorChatKey, id: string, input: StudioChatInputDto, user: JwtPayload) {
    const access = await executorChatAccess(this.prisma, key);
    return this.studio.sendChat(access.orgId, input, user, id, access);
  }

  async remove(key: ExecutorChatKey, id: string, query: DeleteStudioChatSessionQueryDto) {
    const access = await executorChatAccess(this.prisma, key);
    checkOrg(access.orgId, query.expectedOrgId);
    return inStudioOrg(this.prisma, access.orgId, async tx => {
      await recheckExecutorChat(tx, access);
      await requireAssistant(tx, access.orgId);
      const where = { id, ...executorChatWhere(access) };
      const chat = await tx.studioExecutorChat.findUnique({ where, select: { version: true } });
      if (!chat) throw new NotFoundException('Диалог не найден');
      if (chat.version !== query.version) throw new ConflictException('Чат изменился. Обновите список диалогов.');
      await tx.studioExecutorChat.delete({ where: { ...where, version: query.version } });
    });
  }
}
