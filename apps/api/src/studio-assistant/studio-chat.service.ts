import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Event, Prisma, StudioAssistantChat } from '@prisma/client';
import { assertCurrentConsent } from '../auth/account-identity';
import { SessionAccessService } from '../auth/session-access.service';
import type { JwtPayload } from '../auth/auth.service';
import { consumeAnswer, requireAnswer, requireAssistant } from '../org/studio-assistant.config';
import { runStudioChat, type StudioChatAction } from '../org/studio-assistant.mcp';
import { appendTurn, assistantContext, assistantInput, assistantMessages, draftChanges, saveDraft } from '../org/studio-draft';
import { inStudioOrg } from '../org/studio-transaction';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateStudioChatSessionDto, DeleteStudioChatSessionQueryDto, STUDIO_GUIDE_TOPICS,
  StudioChatDto, StudioChatInputDto, StudioChatSessionDto,
} from './studio-chat.dto';
import { executorChatWhere, recheckExecutorChat, type ExecutorChatAccess } from './executor-chat-access';
import { confirmBouts, pendingBouts, previewBouts, type PendingBouts } from './studio-bouts';

const LEGACY = 'legacy';
type Binding = { eventId?: string; streamId?: string };
type DraftTitle = Pick<Event, 'id' | 'title'>;

export function checkOrg(orgId: string, expectedOrgId: string) {
  if (expectedOrgId !== orgId) throw new ConflictException('Организация изменилась. Откройте чат заново.');
}

function channelLabel(stream: { name: string; slug: string }) {
  return stream.name.trim() || stream.slug || 'Основной канал';
}

function chatName(prompt: string) {
  return Array.from(prompt.trim().replace(/\s+/gu, ' ')).slice(0, 80).join('');
}

// Удаление канала или публикация турнира не удаляют переписку. Возвращаем
// только привязки, которые по-прежнему доступны в этой организации.
async function visibleBindings(db: Prisma.TransactionClient, orgId: string, rows: Binding[]) {
  const eventIds = rows.flatMap(row => row.eventId ? [row.eventId] : []);
  const streamIds = rows.flatMap(row => row.streamId ? [row.streamId] : []);
  const [events, streams] = await Promise.all([
    eventIds.length ? db.event.findMany({
      where: { orgId, id: { in: eventIds }, publishedAt: null, startedAt: null, endedAt: null },
      select: { id: true, title: true },
    }) : [],
    streamIds.length ? db.stream.findMany({
      where: { orgId, id: { in: streamIds } }, select: { id: true, name: true, slug: true },
    }) : [],
  ]);
  const drafts = new Map(events.map(event => [event.id, event.title] as const));
  const channels = new Map(streams.map(stream => [stream.id, channelLabel(stream)] as const));
  return rows.map(({ eventId, streamId }) => ({
    ...(drafts.has(eventId) && { eventId, title: drafts.get(eventId) }),
    ...(channels.has(streamId) && { streamId, streamName: channels.get(streamId) }),
  }));
}

async function visibleBinding(
  db: Prisma.TransactionClient, orgId: string, row: Binding, draft?: DraftTitle,
): Promise<Pick<StudioChatDto, 'eventId' | 'title' | 'streamId' | 'streamName'>> {
  if (draft) return { eventId: draft.id, title: draft.title };
  const [bound] = await visibleBindings(db, orgId, [row]);
  return bound;
}

@Injectable()
export class StudioChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionAccessService,
  ) {}

  async listSessions(orgId: string): Promise<StudioChatSessionDto[]> {
    await requireAssistant(this.prisma, orgId);
    const [rows, old] = await Promise.all([
      this.prisma.studioAssistantSession.findMany({
        where: { orgId },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: { id: true, name: true, version: true, updatedAt: true, eventId: true, streamId: true },
      }),
      this.prisma.studioAssistantChat.findUnique({ where: { orgId } }),
    ]);
    const messages = assistantMessages(old?.messages);
    if (messages.length) {
      const first = messages.find(message => message.role === 'user');
      const index = rows.findIndex(row => row.updatedAt < old.updatedAt);
      rows.splice(index < 0 ? rows.length : index, 0, {
        id: LEGACY, name: first && chatName(first.content), eventId: old.eventId, streamId: null,
        version: old.version, updatedAt: old.updatedAt,
      });
    }
    const context = await visibleBindings(this.prisma, orgId, rows);
    return rows.map((row, i) => {
      const bound = context[i];
      return {
        id: row.id, version: row.version, updatedAt: row.updatedAt.toISOString(), ...bound,
        name: bound.title || row.name || bound.streamName || 'Новый диалог',
      };
    });
  }

  async createSession(orgId: string, input: CreateStudioChatSessionDto): Promise<StudioChatDto> {
    const { expectedOrgId, streamId, eventId } = input;
    checkOrg(orgId, expectedOrgId);
    if (eventId && streamId) throw new BadRequestException('Выберите канал или турнир');
    return inStudioOrg(this.prisma, orgId, async tx => {
      await requireAssistant(tx, orgId);
      const draft = await assistantContext(tx, orgId, eventId);
      const bound = await visibleBinding(tx, orgId, input, draft?.event);
      if (streamId && !bound.streamId) throw new NotFoundException('Канал не найден');
      const session = await tx.studioAssistantSession.create({
        data: { orgId, streamId, eventId }, select: { id: true, version: true },
      });
      return { orgId, sessionId: session.id, version: session.version, messages: [], ...bound };
    });
  }

  async deleteSession(orgId: string, id: string, query: DeleteStudioChatSessionQueryDto): Promise<void> {
    checkOrg(orgId, query.expectedOrgId);
    return inStudioOrg(this.prisma, orgId, async tx => {
      await this.readChat(tx, orgId, id, query.version);
      if (id === LEGACY) {
        // Старый API использует один и тот же идентификатор. Очищаем все данные,
        // сохраняя счётчик, чтобы старая вкладка не совпала по версии с новым чатом.
        await tx.studioAssistantChat.update({
          where: { orgId }, data: { messages: [], topic: null, eventId: null, version: { increment: 1 } },
        });
      } else {
        await tx.studioAssistantSession.delete({ where: { id, orgId } });
      }
    });
  }

  private async readChat(
    db: Prisma.TransactionClient, orgId: string, id?: string, expectedVersion?: number, executor?: ExecutorChatAccess,
  ) {
    const grant = await requireAssistant(db, orgId);
    if (executor && (!id || id === LEGACY)) throw new NotFoundException('Диалог не найден');
    const chat: Pick<StudioAssistantChat, 'messages' | 'version' | 'topic'> & Binding = executor
      ? await db.studioExecutorChat.findUnique({ where: { id, ...executorChatWhere(executor) } })
      : id && id !== LEGACY
        ? await db.studioAssistantSession.findUnique({ where: { id, orgId } })
        : await db.studioAssistantChat.findUnique({ where: { orgId } });
    const messages = assistantMessages(chat?.messages);
    if (id && (!chat || (id === LEGACY && !messages.length))) throw new NotFoundException('Диалог не найден');
    const version = chat?.version ?? 0;
    if (expectedVersion !== undefined && expectedVersion !== version) {
      throw new ConflictException('Чат изменился. Обновите диалог и повторите запрос.');
    }
    const topic = STUDIO_GUIDE_TOPICS.find(value => value === chat?.topic);
    return { grant, version, eventId: chat?.eventId, streamId: chat?.streamId, messages, topic, pending: pendingBouts(chat?.messages) };
  }

  async chat(orgId: string, sessionId?: string, executor?: ExecutorChatAccess): Promise<StudioChatDto> {
    const chat = await this.readChat(this.prisma, orgId, sessionId, undefined, executor);
    const { version, messages, topic } = chat;
    const bound = executor ? { eventId: executor.eventId, title: executor.title } : await visibleBinding(this.prisma, orgId, chat);
    const canConfirmBouts = chat.pending && !!bound.eventId && (!executor || executor.editable);
    return { orgId, sessionId, version, messages, topic, ...bound, ...(canConfirmBouts && { canConfirmBouts }) };
  }

  async sendChat(
    orgId: string, input: StudioChatInputDto, user: JwtPayload, sessionId?: string, executor?: ExecutorChatAccess,
  ): Promise<StudioChatDto> {
    const { expectedOrgId, version, eventId, section, prompt, timeZone } = input;
    checkOrg(orgId, expectedOrgId);
    const chat = await this.readChat(this.prisma, orgId, sessionId, version, executor);
    if (sessionId && eventId && (chat.streamId || (chat.eventId && chat.eventId !== eventId))) {
      throw new ConflictException('Для другого турнира откройте отдельный диалог.');
    }
    // Только явный выбор клиента разрешает править турнир. Сохранённая привязка
    // остаётся в диалоге и при запросах справки без eventId.
    const draft = await assistantContext(this.prisma, orgId, eventId, undefined, executor?.executorId);
    const request = assistantInput(prompt, timeZone, chat.messages, draft);
    const canCreate = !executor && (!sessionId || !(chat.streamId || chat.eventId || eventId));
    const stream = chat.streamId && await this.prisma.stream.findUnique({
      where: { id: chat.streamId, orgId }, select: { name: true, slug: true },
    });

    // Запрос к модели не удерживает транзакцию. Пока ждём, сессия или данные могут измениться.
    const persist = async (action: StudioChatAction | { kind: 'confirm' }, countAnswer: boolean) => {
      const session = await this.sessions.check(user);
      if (executor) {
        if (!session || session.accountId !== executor.accountId || action.kind === 'create') {
          throw new ConflictException('Откройте чат нужного турнира.');
        }
        assertCurrentConsent(session.account);
      }
      return inStudioOrg(this.prisma, orgId, async (tx) => {
        const access = executor && await recheckExecutorChat(tx, executor);
        const latest = await this.readChat(tx, orgId, sessionId, version, access);
        if (countAnswer) await consumeAnswer(tx, orgId, chat.grant, latest.grant);
        if (latest.eventId !== chat.eventId || latest.streamId !== chat.streamId) {
          throw new ConflictException('Контекст диалога изменился. Откройте диалог заново.');
        }
        const current = await assistantContext(tx, orgId, eventId, draft?.revision, access?.executorId);
        let selected: DraftTitle | undefined = current?.event;
        let content: string;
        let result: StudioChatDto['action'] = 'reply';
        let topic: StudioChatDto['topic'];
        let pending: PendingBouts | undefined;
        if (action.kind === 'confirm') {
          if (!current || !latest.pending || latest.eventId !== eventId) {
            throw new ConflictException('Откройте черновик с предложенным расписанием.');
          }
          const saved = await confirmBouts(tx, orgId, current, latest.pending);
          content = saved.content;
          if (saved.updated) result = 'update';
          topic = 'bouts';
        } else if (action.kind === 'bouts') {
          if (!current) throw new ConflictException('Выберите черновик турнира');
          const requests = chat.messages.filter(message => message.role === 'user').map(message => message.content);
          ({ content, pending } = previewBouts(current, action.plan, [...requests, request.prompt]));
          topic = 'bouts';
        } else if (action.kind === 'reply') {
          content = action.content;
          topic = action.topic;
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
        const messages = appendTurn(chat.messages, request.prompt, content);
        const stored = pending ? [...messages.slice(0, -1), { ...messages.at(-1), pendingBouts: pending }] : messages;
        const data = { messages: stored, eventId: selected?.id ?? (sessionId ? chat.eventId : null), topic: topic ?? null };
        const bound: Binding & { title?: string; streamName?: string } = access
          ? { eventId: access.eventId, title: selected?.title ?? access.title }
          : await visibleBinding(tx, orgId, { eventId: data.eventId, streamId: chat.streamId }, selected);
        if (bound.streamName !== (stream ? channelLabel(stream) : undefined)) {
          throw new ConflictException('Канал изменился. Откройте диалог заново.');
        }
        const changes = {
          messages: stored, topic: data.topic, version: { increment: 1 }, ...(version === 0 && { name: chatName(request.prompt) }),
        };
        const select = { version: true } as const;
        const saved = access
          ? await tx.studioExecutorChat.update({
            where: { id: sessionId, version, ...executorChatWhere(access) }, data: changes, select,
          })
          : sessionId && sessionId !== LEGACY
            ? await tx.studioAssistantSession.update({
              where: { id: sessionId, orgId, version }, data: { ...changes, eventId: data.eventId }, select,
            })
            : await tx.studioAssistantChat.upsert({
              where: { orgId }, create: { orgId, ...data }, update: { ...data, version: { increment: 1 } }, select,
            });
        return {
          orgId, sessionId, version: saved.version, messages, action: result, topic, ...bound,
          ...(pending && { canConfirmBouts: true }),
        };
      });
    };

    if (chat.pending && /^(?:да|подтверждаю|добавить схватки|да,? добавь)[.!]?$/iu.test(request.prompt)) {
      return persist({ kind: 'confirm' }, false);
    }
    if (chat.pending && /^(?:нет|отмена|отмени|не добавляй)[.!]?$/iu.test(request.prompt)) {
      return persist({ kind: 'reply', content: 'Отменил добавление схваток. Расписание осталось прежним.' }, false);
    }
    const venueNumbers = draft?.event.venues.map(venue => venue.number);
    requireAnswer(chat.grant);
    return runStudioChat({
      ...request, section: executor ? 'event' : section, canCreate, delegated: !!executor, venueNumbers, streamName: stream?.name,
    }, action => persist(action, true));
  }
}
