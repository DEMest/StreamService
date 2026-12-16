import { ConflictException, Injectable } from '@nestjs/common';
import type { Event, Prisma } from '@prisma/client';
import { AccountSessionsService } from '../auth/account-sessions.service';
import type { JwtPayload } from '../auth/auth.service';
import { requireAssistant } from '../org/studio-assistant.config';
import { runStudioChat } from '../org/studio-assistant.mcp';
import { appendTurn, assistantContext, assistantInput, assistantMessages, draftChanges, saveDraft } from '../org/studio-draft';
import { inStudioOrg } from '../org/studio-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { STUDIO_GUIDE_TOPICS, StudioChatDto, StudioChatInputDto } from './studio-chat.dto';

@Injectable()
export class StudioChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: AccountSessionsService,
  ) {}

  private async readChat(db: Prisma.TransactionClient, orgId: string, expectedVersion?: number) {
    await requireAssistant(db, orgId);
    const chat = await db.studioAssistantChat.findUnique({ where: { orgId } });
    const version = chat?.version ?? 0;
    if (expectedVersion !== undefined && expectedVersion !== version) {
      throw new ConflictException('Чат изменился. Обновите диалог и повторите запрос.');
    }
    const topic = STUDIO_GUIDE_TOPICS.find(value => value === chat?.topic);
    return { version, eventId: chat?.eventId, messages: assistantMessages(chat?.messages), topic };
  }

  async chat(orgId: string): Promise<StudioChatDto> {
    const { version, eventId, messages, topic } = await this.readChat(this.prisma, orgId);
    const event = eventId && await this.prisma.event.findUnique({
      where: { id: eventId, orgId, publishedAt: null, startedAt: null, endedAt: null },
      select: { id: true, title: true },
    });
    return { orgId, version, messages, topic, ...(event && { eventId: event.id, title: event.title }) };
  }

  async sendChat(orgId: string, input: StudioChatInputDto, user: JwtPayload): Promise<StudioChatDto> {
    const { expectedOrgId, version, eventId, section, prompt, timeZone } = input;
    if (expectedOrgId !== orgId) throw new ConflictException('Организация изменилась. Откройте чат заново.');
    const { messages: history } = await this.readChat(this.prisma, orgId, version);
    // Только явный выбор клиента разрешает править турнир. Сохранённая привязка нужна для открытия панели.
    const draft = await assistantContext(this.prisma, orgId, eventId);
    const request = assistantInput(prompt, timeZone, history, draft);

    // Запрос к модели не удерживает транзакцию. Пока ждём, сессия или данные могут измениться.
    return runStudioChat({ ...request, section }, async (action) => {
      if (user.sessionId) await this.sessions.access(user);
      return inStudioOrg(this.prisma, orgId, async (tx) => {
        await this.readChat(tx, orgId, version);
        const current = await assistantContext(tx, orgId, eventId, draft?.revision);
        let selected: Pick<Event, 'id' | 'title'> | undefined = current?.event;
        let content: string;
        let result: StudioChatDto['action'] = 'reply';
        if (action.kind === 'reply') {
          content = action.content;
        } else {
          const target = action.kind === 'update' ? current?.event : undefined;
          if (action.kind === 'update' && !target) throw new ConflictException('Выберите черновик турнира');
          const plan = draftChanges(action.changes, action.question, timeZone, target);
          // Явная просьба о пустом турнире приходит как create({}). Один вопрос не создаёт турнир.
          content = plan.content || 'Создан пустой черновик турнира.';
          if (!plan.questionOnly) {
            selected = await saveDraft(tx, orgId, target?.id, plan);
            result = action.kind;
          }
        }
        const messages = appendTurn(history, request.prompt, content);
        const topic = action.kind === 'reply' ? action.topic : undefined;
        const data = { messages, eventId: selected?.id ?? null, topic: topic ?? null };
        const saved = await tx.studioAssistantChat.upsert({
          where: { orgId }, create: { orgId, ...data }, update: { ...data, version: { increment: 1 } },
          select: { version: true },
        });
        return {
          orgId, version: saved.version, messages, action: result, topic,
          ...(selected && { eventId: selected.id, title: selected.title }),
        };
      });
    });
  }
}
