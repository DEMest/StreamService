import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Athlete, Bout, Event, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { AccountSessionsService } from '../auth/account-sessions.service';
import type { JwtPayload } from '../auth/auth.service';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { athleteIdentityKey } from '../event/athlete-identity';
import { calendarSelect, eventCalendar } from '../event/event-calendar';
import { boutStatus } from '../event/bout-status';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { toEventPartner } from '../event/event-partner';
import { PrismaService } from '../prisma/prisma.service';
import { BOUT_RECORDINGS_PREFIX } from '../recording/bout-recording-path';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { secretaryEnabled, secretarySelect } from './secretary-access-policy';
import {
  STUDIO_GUIDE_TOPICS, StudioAssistantInputDto, StudioAthleteInputDto, StudioBoutInputDto, StudioChatDto, StudioChatInputDto,
  StudioCornerInputDto,
  StudioEventInputDto, StudioEventPageDto, StudioEventSummaryDto, StudioImportDto, StudioPartnerInputDto,
  StudioTournamentDto, StudioVenueInputDto,
} from './studio-event.dto';
import { eventTimeFormatter, fromLocalTime, toLocalTime } from './studio-event-time';
import { studioAssistantConfigured } from './studio-assistant.config';
import { AssistantMessage, runStudioAssistant, runStudioChat } from './studio-assistant.mcp';
import { assistantContext, assistantInput, assistantMessages, draftChanges, eventData, saveDraft } from './studio-draft';

const STUDIO_URL = '/api/v1/org/events';
const eventSummarySelect = { id: true, title: true, publishedAt: true, ...calendarSelect } as const;
// Двенадцать последних пар вопрос/ответ и актуальные поля турнира составляют контекст.
const CHAT_MESSAGES = 24;

function appendTurn(history: AssistantMessage[], prompt: string, content: string): AssistantMessage[] {
  return history.concat({ role: 'user', content: prompt }, { role: 'assistant', content }).slice(-CHAT_MESSAGES);
}

function eventNotFound() {
  return new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
}

function partnerLink(input: string): string {
  const link = input.trim();
  if (/^\/watch\/[a-z\d_-]+(?:\/[a-z\d_-]+)?\/?$/i.test(link)) return link;
  if (/^https?:\/\//i.test(link) && !/[\s\\\x00-\x1f\x7f]/u.test(link)) {
    const url = URL.canParse(link) ? new URL(link) : null;
    if (url?.hostname && !url.username && !url.password) return url.href;
  }
  throw new BadRequestException('Укажите ссылку HTTP(S) или путь к каналу на платформе');
}

function toSummary(event: Pick<Event, keyof typeof eventSummarySelect>): StudioEventSummaryDto {
  return { id: event.id, title: event.title, ...eventCalendar(event), publishedAt: event.publishedAt?.toISOString() ?? null };
}

function athleteData(input: StudioAthleteInputDto) {
  const data = {
    lastName: input.lastName.trim(), firstName: input.firstName.trim(),
    school: input.school?.trim() || null, birthYear: input.birthYear ?? null,
  };
  try {
    return { ...data, identityKey: athleteIdentityKey(data) };
  } catch {
    throw new BadRequestException('В фамилии спортсмена должна быть хотя бы одна буква');
  }
}

function toAthlete(athlete: Athlete | null) {
  if (!athlete) return null;
  const { id, lastName, firstName, school, birthYear, photoPath } = athlete;
  return { id, lastName, firstName, school, birthYear, photoUrl: photoPath ? `${STUDIO_URL}/athletes/${id}/photo` : null };
}

@Injectable()
export class StudioEventService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
    private readonly s3: S3Service,
    private readonly sessions: AccountSessionsService,
  ) {}

  async list(orgId: string, query: CursorQueryDto): Promise<StudioEventPageDto> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, (value): value is { id: string } =>
      !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && EVENT_ID_PATTERN.test(value.id),
    );
    const rows = await this.prisma.event.findMany({
      where: { orgId, org: { isActive: true }, id: after && { lt: after.id } },
      select: eventSummarySelect, orderBy: { id: 'desc' }, take: query.limit + 1,
    });
    return toCursorPage(rows.map(toSummary), query.limit, ({ id }) => ({ id }));
  }

  async get(orgId: string, eventId: string): Promise<StudioTournamentDto> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, orgId, org: { isActive: true } },
      include: {
        org: secretarySelect.org,
        draftChat: { select: { messages: true } },
        venues: { orderBy: { number: 'asc' }, include: { stream: { select: { orgId: true } } } },
        bouts: {
          where: { venue: { eventId } },
          include: { redAthlete: true, blueAthlete: true },
          orderBy: [{ venue: { number: 'asc' } }, { sequence: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        },
      },
    });
    if (!event) throw eventNotFound();
    const { sport, level, timeZone, city, address, lat, lng, regionCode, posterPath, startedAt, endedAt } = event;
    const formatter = eventTimeFormatter(timeZone ?? 'UTC');
    return {
      ...toSummary(event), sport, level, city, address, lat, lng, regionCode,
      posterUrl: posterPath ? `${STUDIO_URL}/${eventId}/poster` : null,
      partner: toEventPartner(event, `${STUDIO_URL}/${eventId}`),
      startedAt: startedAt?.toISOString() ?? null, endedAt: endedAt?.toISOString() ?? null,
      ...(secretaryEnabled(event) && { secretaryEnabled: true }),
      ...(!event.publishedAt && event.draftChat && { assistantMessages: assistantMessages(event.draftChat.messages) }),
      venues: event.venues.map(({ id, number, name, streamId, quad, stream }) => {
        const ownedStream = stream?.orgId === orgId;
        return { id, number, name, streamId: ownedStream ? streamId : null, quad: ownedStream ? quad : null };
      }),
      bouts: event.bouts.map((bout) => ({
        id: bout.id, venueId: bout.venueId, sequence: bout.sequence, weightClass: bout.weightClass,
        localTime: bout.scheduledAt ? toLocalTime(bout.scheduledAt, formatter) : null,
        red: bout.redAthlete?.orgId === orgId ? toAthlete(bout.redAthlete) : null,
        blue: bout.blueAthlete?.orgId === orgId ? toAthlete(bout.blueAthlete) : null,
        ...(bout.quickStart && { quickStart: true, redLabel: bout.redLabel, blueLabel: bout.blueLabel }),
        status: boutStatus(bout),
      })),
    };
  }

  create(orgId: string, input: StudioEventInputDto) {
    return this.inOrg(orgId, (tx) => tx.event.create({
      data: { ...eventData(input), orgId }, select: { id: true },
    }));
  }

  createDraft(orgId: string) {
    return this.create(orgId, {});
  }

  update(orgId: string, eventId: string, input: StudioEventInputDto) {
    return this.inEvent(orgId, eventId, (tx, event) => tx.event.update({
      where: { id: eventId, orgId }, data: eventData(input, event), select: { id: true },
    }));
  }

  async assistantStatus(orgId: string, db: Prisma.TransactionClient = this.prisma) {
    const org = await db.organization.findUnique({
      where: { id: orgId, isActive: true }, select: { studioAssistantEnabled: true },
    });
    if (!org) throw new NotFoundException('Организация не найдена');
    return { enabled: org.studioAssistantEnabled && studioAssistantConfigured() };
  }

  private async requireAssistant(db: Prisma.TransactionClient, orgId: string) {
    if (!(await this.assistantStatus(orgId, db)).enabled) {
      throw new ForbiddenException('Помощник не подключён для этой организации');
    }
  }

  private async currentDraft(db: Prisma.TransactionClient, orgId: string, eventId?: string, revision?: string) {
    const draft = eventId ? await assistantContext(db, orgId, eventId) : null;
    if (revision !== undefined && draft?.revision !== revision) {
      throw new ConflictException('Турнир изменился во время ответа. Обновите страницу и повторите запрос.');
    }
    return draft;
  }

  async assist(orgId: string, { eventId, prompt, timeZone }: StudioAssistantInputDto) {
    await this.requireAssistant(this.prisma, orgId);
    const draft = await this.currentDraft(this.prisma, orgId, eventId);
    const input = assistantInput(prompt, timeZone, draft?.history ?? [], draft);
    return runStudioAssistant(input, (changes, question) => this.inOrg(orgId, async (tx) => {
      await this.requireAssistant(tx, orgId);
      const current = await this.currentDraft(tx, orgId, eventId, draft?.revision);
      const plan = draftChanges(changes, question, timeZone, current?.event);
      const { id } = await saveDraft(tx, orgId, eventId, plan);
      const messages = appendTurn(input.history, input.prompt, plan.content);
      await tx.studioDraftChat.upsert({
        where: { eventId: id }, create: { eventId: id, messages }, update: { messages, version: { increment: 1 } },
      });
      return { id };
    }));
  }

  private async readChat(db: Prisma.TransactionClient, orgId: string, expectedVersion?: number) {
    await this.requireAssistant(db, orgId);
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
    const draft = await this.currentDraft(this.prisma, orgId, eventId);
    const request = assistantInput(prompt, timeZone, history, draft);

    // Запрос к модели не удерживает транзакцию. Пока ждём, сессия или данные могут измениться.
    return runStudioChat({ ...request, section }, async (action) => {
      if (user.sessionId) await this.sessions.access(user);
      return this.inOrg(orgId, async (tx) => {
        await this.readChat(tx, orgId, version);
        const current = await this.currentDraft(tx, orgId, eventId, draft?.revision);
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

  publish(orgId: string, eventId: string) {
    return this.inEvent(orgId, eventId, async (tx, event) => {
      if (event.publishedAt) return { id: eventId };
      if (!event.title.trim()) throw new ConflictException('Укажите название турнира');
      const venues = await tx.venue.findMany({ where: { eventId }, include: { stream: { select: { orgId: true } } } });
      if (!venues.length || venues.some(({ stream }) => stream && stream.orgId !== orgId)) {
        throw new ConflictException('Настройте ковры турнира перед публикацией');
      }
      const bouts = await tx.bout.findMany({
        where: { eventId }, select: { venueId: true, redAthlete: { select: { id: true, orgId: true } }, blueAthlete: { select: { id: true, orgId: true } } },
      });
      const venueIds = new Set(venues.map(({ id }) => id));
      if (bouts.some(({ venueId, redAthlete, blueAthlete }) =>
        !venueIds.has(venueId) || redAthlete?.orgId !== orgId || blueAthlete?.orgId !== orgId || redAthlete.id === blueAthlete.id,
      )) {
        throw new ConflictException('Укажите двух спортсменов для каждой схватки в расписании');
      }
      // Пока ждали блокировку турнира, организатор мог отключить профиль.
      // Проверяем его в обновлённой строке до фиксации публикации.
      const updated = await tx.event.update({
        where: { id: eventId, orgId }, data: { publishedAt: new Date() },
        select: { id: true, endedAt: true, ...secretarySelect },
      });
      if (!bouts.length && (updated.endedAt || !secretaryEnabled(updated))) {
        throw new ConflictException('Добавьте расписание или включите «Секретаря» для публикации без схваток');
      }
      return { id: updated.id };
    });
  }

  async deleteEvent(orgId: string, eventId: string) {
    const logoPath = await this.inOrg(orgId, async (tx) => {
      const [event] = await tx.$queryRaw<Pick<Event, 'startedAt' | 'endedAt' | 'posterPath' | 'partnerLogoPath'>[]>`
        SELECT "startedAt", "endedAt", "posterPath", "partnerLogoPath" FROM "Event"
        WHERE id = ${eventId} AND "orgId" = ${orgId} FOR UPDATE
      `;
      if (!event) throw eventNotFound();
      if (event.startedAt && !event.endedAt) throw new ConflictException('Завершите турнир перед удалением');
      if (event.posterPath) await this.s3.deleteObject(event.posterPath);
      await this.deleteBoutMedia(tx, eventId);
      await tx.event.delete({ where: { id: eventId, orgId } });
      return event.partnerLogoPath;
    });
    if (logoPath) await this.images.delete(logoPath);
  }

  saveVenue(orgId: string, eventId: string, input: StudioVenueInputDto, venueId?: string) {
    return this.inEvent(orgId, eventId, async (tx) => {
      if (venueId) await this.venue(tx, eventId, venueId);
      const streamId = input.streamId ?? null;
      const quad = input.quad ?? null;
      if (quad !== null && !streamId) throw new BadRequestException('Для четверти кадра выберите поток');
      if (streamId) {
        const stream = await tx.stream.findUnique({ where: { id: streamId, orgId }, select: { feedMode: true } });
        if (!stream) throw new NotFoundException('Поток не найден');
        if (quad !== null && stream.feedMode !== 'composite') {
          throw new BadRequestException('Четверть кадра доступна для композитного потока');
        }
      }
      const existing = await tx.venue.findUnique({ where: { eventId_number: { eventId, number: input.number } }, select: { id: true } });
      if (existing && existing.id !== venueId) throw new ConflictException('Ковёр с таким номером уже есть');
      const data = { number: input.number, name: input.name?.trim() || null, streamId, quad };
      return venueId
        ? tx.venue.update({ where: { id: venueId, eventId }, data, select: { id: true } })
        : tx.venue.create({ data: { ...data, eventId }, select: { id: true } });
    });
  }

  deleteVenue(orgId: string, eventId: string, venueId: string) {
    return this.inEvent(orgId, eventId, async (tx) => {
      await this.venue(tx, eventId, venueId);
      if (await tx.bout.findFirst({ where: { venueId }, select: { id: true } })) {
        throw new ConflictException('Перенесите или удалите схватки этого ковра');
      }
      await tx.venue.delete({ where: { id: venueId, eventId } });
    });
  }

  saveBout(orgId: string, eventId: string, input: StudioBoutInputDto, boutId?: string) {
    return this.inEvent(orgId, eventId, async (tx, event) => {
      const bout = boutId ? await this.boutForUpdate(tx, orgId, eventId, boutId) : null;
      if (bout?.quickStart) throw new ConflictException('Уточните участников быстрой схватки на пульте «Секретарь»');
      const started = bout && boutStatus(bout) !== 'waiting';
      if (started && bout.venueId !== input.venueId) {
        throw new ConflictException('Ковёр начавшейся схватки изменить нельзя');
      }
      const data = await this.boutData(tx, event, input);
      if (started && bout.secretaryProfile !== null &&
        (bout.redAthleteId !== data.redAthleteId || bout.blueAthleteId !== data.blueAthleteId)) {
        throw new ConflictException('После старта или записи результата менять участников схватки нельзя');
      }
      const next = bout?.venueId === data.venueId ? bout.sequence : await this.nextSequence(tx, eventId, data.venueId);
      return boutId
        ? tx.bout.update({ where: { id: boutId, eventId }, data: { ...data, sequence: next }, select: { id: true } })
        : tx.bout.create({ data: { ...data, eventId, sequence: next }, select: { id: true } });
    });
  }

  importBouts(orgId: string, eventId: string, input: StudioImportDto) {
    return this.inEvent(orgId, eventId, async (tx, event) => {
      const ids = input.bouts.map((_, index) =>
        createHash('sha256').update(`${eventId}/${input.importId}/${index}`).digest('hex'),
      );
      const count = await tx.bout.count({ where: { eventId, id: { in: ids } } });
      if (count === ids.length) return { count };
      if (count) throw new ConflictException('Часть этого импорта уже есть в расписании. Загрузите только недостающие строки');

      const groups = await tx.bout.groupBy({ by: ['venueId'], where: { eventId }, _max: { sequence: true } });
      const sequenceByVenue = new Map(groups.map(({ venueId, _max }) => [venueId, _max.sequence ?? 0]));
      const rows: Prisma.BoutCreateManyInput[] = [];
      for (const [index, bout] of input.bouts.entries()) {
        try {
          const data = await this.boutData(tx, event, bout);
          const sequence = (sequenceByVenue.get(data.venueId) ?? 0) + 1;
          sequenceByVenue.set(data.venueId, sequence);
          rows.push({ ...data, id: ids[index], eventId, sequence });
        } catch (error) {
          if (!(error instanceof HttpException)) throw error;
          throw new ApiException(error.getStatus(), 'STUDIO_IMPORT_ROW_INVALID', `Строка ${index + 2}: ${error.message}`);
        }
      }
      return tx.bout.createMany({ data: rows });
    });
  }

  deleteBout(orgId: string, eventId: string, boutId: string) {
    return this.inEvent(orgId, eventId, async (tx) => {
      const bout = await this.boutForUpdate(tx, orgId, eventId, boutId);
      if (bout.quickStart || bout.startedAt || bout.endedAt) throw new ConflictException('Начавшуюся схватку удалить нельзя');
      await this.deleteBoutMedia(tx, eventId, boutId);
      await tx.bout.delete({ where: { id: boutId, eventId } });
    });
  }

  updateAthlete(orgId: string, athleteId: string, input: StudioAthleteInputDto) {
    return this.inOrg(orgId, async (tx) => {
      await this.athlete(tx, orgId, athleteId);
      const data = athleteData(input);
      const existing = await tx.athlete.findUnique({
        where: { orgId_identityKey: { orgId, identityKey: data.identityKey } }, select: { id: true },
      });
      if (existing && existing.id !== athleteId) throw new ConflictException('Спортсмен с такими данными уже есть');
      return tx.athlete.update({ where: { id: athleteId, orgId }, data, select: { id: true } });
    });
  }

  deleteAthlete(orgId: string, athleteId: string) {
    return this.inOrg(orgId, async (tx) => {
      const athlete = await this.athlete(tx, orgId, athleteId);
      if (await tx.bout.findFirst({ where: { OR: [{ redAthleteId: athleteId }, { blueAthleteId: athleteId }] }, select: { id: true } })) {
        throw new ConflictException('Спортсмен участвует в схватках');
      }
      if (athlete.photoPath) await this.s3.deleteObject(athlete.photoPath);
      await tx.athlete.delete({ where: { id: athleteId, orgId } });
    });
  }

  async getPoster(orgId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId, orgId, org: { isActive: true } } });
    if (!event) throw eventNotFound();
    return this.readImage(event.posterPath);
  }

  changePoster(orgId: string, eventId: string, file?: Express.Multer.File) {
    return this.inEvent(orgId, eventId, async (tx, event) => {
      const posterPath = await this.changeImage(event.posterPath, `images/event/${eventId}.jpg`, [720, 960], file);
      return tx.event.update({ where: { id: eventId, orgId }, data: { posterPath }, select: { id: true } });
    });
  }

  async getPartnerLogo(orgId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, orgId, org: { isActive: true } }, select: { partnerLogoPath: true },
    });
    if (!event) throw eventNotFound();
    return this.readImage(event.partnerLogoPath);
  }

  async savePartner(orgId: string, eventId: string, input: StudioPartnerInputDto, file?: Express.Multer.File) {
    let uploadedPath: string | null = null;
    const { partner, oldPath } = await this.inEvent(orgId, eventId, async (tx, event) => {
      const text = input.text.trim();
      const link = partnerLink(input.link);
      if (file) {
        // Новый ключ сохраняет старый логотип до коммита обновления турнира.
        const key = `images/event-partner/${eventId}/${randomUUID()}.jpg`;
        uploadedPath = await this.changeImage(null, key, [400, 400], file);
      }
      const logoPath = uploadedPath ?? event.partnerLogoPath;
      if (!logoPath) throw new BadRequestException('Загрузите логотип партнёра');
      await tx.event.update({
        where: { id: eventId, orgId },
        data: { partnerText: text, partnerLink: link, partnerLogoPath: logoPath },
        select: { id: true },
      });
      return {
        partner: { text, link, logoUrl: `${STUDIO_URL}/${eventId}/partner/logo` },
        oldPath: file && event.partnerLogoPath,
      };
    }).catch(async (error: unknown) => {
      if (uploadedPath) await this.images.delete(uploadedPath);
      throw error;
    });
    if (oldPath) await this.images.delete(oldPath);
    return partner;
  }

  async deletePartner(orgId: string, eventId: string): Promise<void> {
    const path = await this.inEvent(orgId, eventId, async (tx, event) => {
      await tx.event.update({
        where: { id: eventId, orgId },
        data: { partnerText: null, partnerLink: null, partnerLogoPath: null },
      });
      return event.partnerLogoPath;
    });
    if (path) await this.images.delete(path);
  }

  async getPhoto(orgId: string, athleteId: string) {
    const athlete = await this.athlete(this.prisma, orgId, athleteId);
    return this.readImage(athlete.photoPath);
  }

  changePhoto(orgId: string, athleteId: string, file?: Express.Multer.File) {
    return this.inOrg(orgId, async (tx) => {
      const athlete = await this.athlete(tx, orgId, athleteId);
      const photoPath = await this.changeImage(athlete.photoPath, `images/athlete/${athleteId}.jpg`, [400, 400], file);
      return tx.athlete.update({ where: { id: athleteId, orgId }, data: { photoPath }, select: { id: true } });
    });
  }

  private async readImage(path: string | null) {
    const buffer = path && await this.images.serve(path);
    if (!buffer) throw new NotFoundException('Изображение не найдено');
    return buffer;
  }

  private async changeImage(path: string | null, key: string, size: [number, number], file?: Express.Multer.File) {
    if (!file) {
      if (path) await this.s3.deleteObject(path);
      return null;
    }
    const jpeg = file.buffer[0] === 255 && file.buffer[1] === 216;
    const png = file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const webp = file.buffer.toString('ascii', 0, 4) === 'RIFF' && file.buffer.toString('ascii', 8, 12) === 'WEBP';
    const signature = new Map([['image/jpeg', jpeg], ['image/png', png], ['image/webp', webp]]);
    if (!signature.get(file.mimetype)) throw new UnsupportedMediaTypeException('Загрузите изображение JPEG, PNG или WebP');
    const target = path ?? key;
    await this.images.upload(target, file.buffer, ...size, 'contain');
    return target;
  }

  private async deleteBoutMedia(tx: Prisma.TransactionClient, eventId: string, boutId?: string): Promise<void> {
    const where = { boutId, bout: { eventId } };
    const locked = await tx.boutRecording.updateMany({ where, data: { nextAttemptAt: null } });
    if (locked.count) {
      const eventPrefix = `${BOUT_RECORDINGS_PREFIX}/${eventId}/`;
      await this.s3.deleteByPrefix(boutId ? `${eventPrefix}${boutId}/` : eventPrefix);
    }
  }

  private inOrg<T>(orgId: string, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // Сериализует правки расписания и справочника спортсменов с удалением организации.
      const [org] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Organization" WHERE id = ${orgId} AND "isActive" FOR NO KEY UPDATE
      `;
      if (!org) throw new NotFoundException('Организация не найдена');
      return run(tx);
    }, { timeout: 30_000, maxWait: 10_000 });
  }

  private inEvent<T>(orgId: string, eventId: string, run: (tx: Prisma.TransactionClient, event: Event) => Promise<T>) {
    return this.inOrg(orgId, async (tx) => {
      const event = await tx.event.findUnique({ where: { id: eventId, orgId } });
      if (!event) throw eventNotFound();
      return run(tx, event);
    });
  }

  private async venue(tx: Prisma.TransactionClient, eventId: string, venueId: string) {
    const venue = await tx.venue.findUnique({ where: { id: venueId, eventId }, select: { id: true } });
    if (!venue) throw new NotFoundException('Ковёр не найден');
    return venue;
  }

  private async athlete(tx: Prisma.TransactionClient, orgId: string, athleteId: string) {
    const athlete = await tx.athlete.findUnique({ where: { id: athleteId, orgId, org: { isActive: true } } });
    if (!athlete) throw new NotFoundException('Спортсмен не найден');
    return athlete;
  }

  private async boutForUpdate(tx: Prisma.TransactionClient, orgId: string, eventId: string, boutId: string) {
    type Pair = Pick<Bout, 'venueId' | 'sequence' | 'startedAt' | 'endedAt' | 'redAthleteId' | 'blueAthleteId' | 'quickStart'>;
    // После чтения турнира в inEvent могли включить профиль и запустить схватку.
    // Блокируем турнир перед схваткой в том же порядке, что при записи счёта.
    const [bout] = await tx.$queryRaw<(Pair & Pick<Event, 'secretaryProfile'>)[]>`
      WITH tournament AS (
        SELECT id, "secretaryProfile" FROM "Event"
        WHERE id = ${eventId} AND "orgId" = ${orgId} FOR SHARE
      )
      SELECT e."secretaryProfile", b."venueId", b.sequence, b."startedAt", b."endedAt",
             b."redAthleteId", b."blueAthleteId", b."quickStart"
      FROM tournament e JOIN "Bout" b ON b."eventId" = e.id
      WHERE b.id = ${boutId}
      FOR UPDATE OF b
    `;
    if (!bout) throw new NotFoundException('Схватка не найдена');
    return bout;
  }

  private async nextSequence(tx: Prisma.TransactionClient, eventId: string, venueId: string) {
    const { _max } = await tx.bout.aggregate({ where: { eventId, venueId }, _max: { sequence: true } });
    return (_max.sequence ?? 0) + 1;
  }

  private async boutData(tx: Prisma.TransactionClient, event: Event, input: StudioBoutInputDto) {
    const { id: venueId } = await this.venue(tx, event.id, input.venueId);
    const scheduledAt = input.localTime ? fromLocalTime(input.localTime, eventTimeFormatter(event.timeZone ?? 'UTC')) : null;
    const redAthleteId = await this.resolveCorner(tx, event.orgId, input.red);
    const blueAthleteId = await this.resolveCorner(tx, event.orgId, input.blue);
    if (redAthleteId === blueAthleteId) throw new BadRequestException('В красном и синем углах должны быть разные спортсмены');
    return { venueId, scheduledAt, redAthleteId, blueAthleteId, weightClass: input.weightClass?.trim() || null };
  }

  private async resolveCorner(tx: Prisma.TransactionClient, orgId: string, { athleteId, athlete }: StudioCornerInputDto) {
    if (athleteId && !athlete) return (await this.athlete(tx, orgId, athleteId)).id;
    if (!athlete || athleteId) throw new BadRequestException('Выберите спортсмена или введите его данные');
    const data = athleteData(athlete);
    const saved = await tx.athlete.upsert({
      where: { orgId_identityKey: { orgId, identityKey: data.identityKey } },
      create: { ...data, orgId }, update: {}, select: { id: true },
    });
    return saved.id;
  }
}
