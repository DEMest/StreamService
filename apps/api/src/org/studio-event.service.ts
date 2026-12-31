import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, Optional,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Athlete, Bout, Event, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { confirmedLink, linkId, saveLink, StoredLink } from '../catalog/catalog-links';
import { UwwSource } from '../catalog/uww.source';
import { multiviewLayout, MultiviewLayoutDto } from '../common/viewer-layout.dto';
import { ApiException } from '../common/api/api-error';
import { decodeCursor, toCursorPage } from '../common/api/cursor';
import { calendarSelect, eventCalendar } from '../event/event-calendar';
import { boutStatus } from '../event/bout-status';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { toEventPartner } from '../event/event-partner';
import { publicEventWhere } from '../event/event-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { BOUT_RECORDINGS_PREFIX } from '../recording/bout-recording-path';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { secretaryEnabled, secretarySelect } from './secretary-access-policy';
import {
  StudioAssistantInputDto, StudioAthleteInputDto, StudioBoutInputDto, StudioCornerInputDto, StudioTournamentDto, StudioEventInputDto,
  StudioEventPageDto, StudioEventsQueryDto, StudioEventSummaryDto, StudioImportDto, StudioPartnerInputDto, StudioVenueInputDto,
} from './studio-event.dto';
import { eventTimeFormatter, fromLocalTime, toLocalTime } from './studio-event-time';
import { assistantStatus, consumeAnswer, requireAnswer, requireAssistant } from './studio-assistant.config';
import { runStudioAssistant } from './studio-assistant.mcp';
import { appendTurn, assistantContext, assistantInput, assistantMessages, draftChanges, eventData, saveDraft } from './studio-draft';
import { athleteData, boutSequence, saveStudioAthlete } from './studio-schedule';
import { managedStreamFilter } from '../stream/stream-management';
import { executorFilter, type EventAccess, type ParticipantAccess, type StudioScope } from './studio-event-access';
import { inStudioOrg } from './studio-transaction';

const STUDIO_URL = '/api/v1/org/events';
const eventSummarySelect = { id: true, title: true, publishedAt: true, ...calendarSelect } as const;
const premiereBoutSelect = {
  venueId: true, startedAt: true, endedAt: true, arenaNumber: true, arenaStage: true, arenaRosterConflict: true,
  redAthlete: { select: { id: true, orgId: true } }, blueAthlete: { select: { id: true, orgId: true } },
} satisfies Prisma.BoutSelect;
type PremiereBout = Prisma.BoutGetPayload<{ select: typeof premiereBoutSelect }>;

function pendingArenaRound(bout: PremiereBout, orgId: string) {
  const { redAthlete, blueAthlete } = bout;
  if (bout.arenaNumber === null || bout.arenaRosterConflict || boutStatus(bout) !== 'waiting') return;
  if (redAthlete && blueAthlete) return;
  const known = redAthlete ?? blueAthlete;
  if (known && known.orgId !== orgId) return;
  // Arena передаёт roundFriendlyName. «1/4 Final» тоже содержит Final, поэтому сравниваем целиком.
  switch (bout.arenaStage) {
    case '1/2 Final': return 'semifinal';
    case 'Final 3-5': return 'bronze';
    case 'Final 1-2': return 'final';
  }
}

function eventNotFound() {
  return new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
}

// Доступ к турниру не открывает каналы организации, даже если на них уже идут схватки.
function venueStreamScope({ orgId, executorAccountId }: EventAccess) {
  return managedStreamFilter(orgId, executorAccountId);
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

function toAthlete(athlete: (Athlete & { catalogLink: StoredLink | null }) | null, eventId?: string) {
  if (!athlete) return null;
  const { id, lastName, firstName, school, birthYear, photoPath } = athlete;
  return { id, lastName, firstName, school, birthYear,
    countryCode: athlete.countryCode ?? undefined, catalogRef: linkId(athlete.catalogLink),
    photoUrl: photoPath ? `${STUDIO_URL}/athletes/${id}/photo${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''}` : null };
}

// При совпадении ФИО и года upsert может вернуть чужого участника из
// закрытого черновика. Проверяем всю заявку до создания первой схватки.
export async function checkRoster(tx: Prisma.TransactionClient, access: EventAccess, athleteIds: string[]) {
  if (!access.delegated) return;
  const visible = { event: { orgId: access.orgId, OR: [publicEventWhere, executorFilter(access.executorAccountId)] } };
  const hidden = await tx.athlete.findFirst({
    where: {
      orgId: access.orgId, id: { in: [...new Set(athleteIds)] },
      OR: [{ redBouts: { some: {} } }, { blueBouts: { some: {} } }],
      redBouts: { none: visible }, blueBouts: { none: visible },
    },
    select: { id: true },
  });
  if (hidden) throw new ConflictException('Попросите организатора подтвердить состав участников');
}

@Injectable()
export class StudioEventService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
    private readonly s3: S3Service,
    @Optional() private readonly uww?: UwwSource,
  ) {}

  async list(scope: StudioScope, query: StudioEventsQueryDto): Promise<StudioEventPageDto> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, (value): value is { id: string } =>
      !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && EVENT_ID_PATTERN.test(value.id),
    );
    const delegated = 'executorAccountId' in scope;
    const rows = await this.prisma.event.findMany({
      where: {
        ...(delegated ? executorFilter(scope.executorAccountId) : scope),
        org: { isActive: true, id: query.orgId }, id: after && { lt: after.id },
      },
      select: {
        ...eventSummarySelect, sport: true, discipline: true, posterPath: true,
        org: { select: { name: true } },
        executors: {
          where: { executor: delegated ? { accountId: scope.executorAccountId } : {
            orgId: scope.orgId, OR: [{ accountId: { not: null } }, { expiresAt: { gt: new Date() } }],
          } },
          select: { canAssignSecretaries: true, canUseAssistant: true, executor: { select: {
            id: true, nickname: true, accountId: true, expiresAt: true,
          } } }, orderBy: { executorId: 'asc' },
        },
      },
      orderBy: { id: 'desc' }, take: query.limit + 1,
    });
    const items = rows.map(row => {
      const executions = row.executors.map(({ canAssignSecretaries, canUseAssistant, executor }) => ({
        id: executor.id, nickname: executor.nickname, pending: !executor.accountId,
        expiresAt: executor.expiresAt?.toISOString() ?? null, canAssignSecretaries, canUseAssistant,
      }));
      return {
        ...toSummary(row), orgName: row.org.name, executions,
        sport: row.sport, discipline: row.discipline ?? undefined,
        posterUrl: row.posterPath ? `${STUDIO_URL}/${row.id}/poster` : null,
        execution: executions.length === 1 ? executions[0] : null,
      };
    });
    return { delegated, ...toCursorPage(items, query.limit, ({ id }) => ({ id })) };
  }

  async get({ orgId, executorAccountId, delegated }: EventAccess, eventId: string): Promise<StudioTournamentDto> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, orgId, ...executorFilter(executorAccountId), org: { isActive: true } },
      include: {
        org: secretarySelect.org,
        catalogLink: true,
        draftChat: !delegated && { select: { messages: true } },
        venues: {
          orderBy: { number: 'asc' },
          include: { stream: { select: {
            orgId: true, executors: delegated && {
              where: { executor: { orgId, accountId: executorAccountId } }, select: { executorId: true }, take: 1,
            },
          } } },
        },
        bouts: {
          where: { venue: { eventId } },
          include: {
            redAthlete: { include: { catalogLink: true } }, blueAthlete: { include: { catalogLink: true } },
          },
          orderBy: [{ venue: { number: 'asc' } }, { sequence: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        },
      },
    });
    if (!event) throw eventNotFound();
    const { sport, level, timeZone, city, address, lat, lng, regionCode, posterPath, startedAt, endedAt } = event;
    const formatter = eventTimeFormatter(timeZone ?? 'UTC');
    return {
      ...(delegated && { delegated: true }),
      multiviewLayout: multiviewLayout(event.multiviewLayout, event.venues),
      ...toSummary(event), sport, level, city, address, lat, lng, regionCode,
      catalogRef: linkId(event.catalogLink), discipline: event.discipline ?? undefined, ageGroup: event.ageGroup ?? undefined,
      posterUrl: posterPath ? `${STUDIO_URL}/${eventId}/poster` : null,
      partner: toEventPartner(event, `${STUDIO_URL}/${eventId}`),
      startedAt: startedAt?.toISOString() ?? null, endedAt: endedAt?.toISOString() ?? null,
      ...(secretaryEnabled(event) && { secretaryEnabled: true }),
      ...(!delegated && !event.publishedAt && event.draftChat && { assistantMessages: assistantMessages(event.draftChat.messages) }),
      venues: event.venues.map(({ id, number, name, streamId, quad, stream }) => {
        if (delegated && streamId && !stream?.executors?.length) {
          return { id, number, name, streamId: null, quad: null, streamLocked: true };
        }
        const ownedStream = stream?.orgId === orgId;
        return { id, number, name, streamId: ownedStream ? streamId : null, quad: ownedStream ? quad : null };
      }),
      bouts: event.bouts.map((bout) => ({
        id: bout.id, venueId: bout.venueId, sequence: bout.sequence, weightClass: bout.weightClass,
        localTime: bout.scheduledAt ? toLocalTime(bout.scheduledAt, formatter) : null,
        red: bout.redAthlete?.orgId === orgId ? toAthlete(bout.redAthlete, delegated ? eventId : undefined) : null,
        blue: bout.blueAthlete?.orgId === orgId ? toAthlete(bout.blueAthlete, delegated ? eventId : undefined) : null,
        pendingArenaRound: pendingArenaRound(bout, orgId),
        ...(bout.quickStart && { quickStart: true }),
        ...((bout.quickStart || bout.redLabel || bout.blueLabel) && { redLabel: bout.redLabel, blueLabel: bout.blueLabel }),
        status: boutStatus(bout),
      })),
    };
  }

  async create(orgId: string, input: StudioEventInputDto) {
    const link = await confirmedLink(this.uww, 'event', input.catalogRef);
    return this.inOrg(orgId, async (tx) => {
      const saved = await tx.event.create({ data: { ...eventData(input), orgId }, select: { id: true } });
      await saveLink(tx, orgId, { eventId: saved.id }, link);
      return saved;
    });
  }

  createDraft(orgId: string) {
    return this.create(orgId, {});
  }

  async update(access: EventAccess, eventId: string, input: StudioEventInputDto) {
    const { orgId } = access;
    if (input.catalogRef) await this.checkEventOwner(access, eventId);
    const link = await confirmedLink(this.uww, 'event', input.catalogRef);
    return this.inEvent(access, eventId, async (tx, event) => {
      await saveLink(tx, orgId, { eventId }, link);
      return tx.event.update({
        where: { id: eventId, orgId }, data: eventData(input, event), select: { id: true },
      });
    });
  }

  private async checkEventOwner(access: EventAccess, eventId: string) {
    const { orgId, executorAccountId } = access;
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, orgId, ...executorFilter(executorAccountId), org: { isActive: true } }, select: { id: true },
    });
    if (!event) throw eventNotFound();
  }

  assistantStatus(orgId: string) {
    return assistantStatus(this.prisma, orgId);
  }

  async assist(orgId: string, { eventId, prompt, timeZone }: StudioAssistantInputDto) {
    const grant = await requireAssistant(this.prisma, orgId);
    requireAnswer(grant);
    const draft = await assistantContext(this.prisma, orgId, eventId);
    const input = assistantInput(prompt, timeZone, draft?.history ?? [], draft);
    return runStudioAssistant(input, (changes, question) => this.inOrg(orgId, async (tx) => {
      await consumeAnswer(tx, orgId, grant, await requireAssistant(tx, orgId));
      const current = await assistantContext(tx, orgId, eventId, draft?.revision);
      const plan = draftChanges(changes, question, timeZone, current?.event);
      const { id } = await saveDraft(tx, orgId, eventId, plan);
      const messages = appendTurn(input.history, input.prompt, plan.content);
      await tx.studioDraftChat.upsert({
        where: { eventId: id }, create: { eventId: id, messages }, update: { messages, version: { increment: 1 } },
      });
      return { id };
    }));
  }

  publish(access: EventAccess, eventId: string) {
    const { orgId } = access;
    return this.inEvent(access, eventId, async (tx, event) => {
      if (event.publishedAt) return { id: eventId };
      if (!event.title.trim()) throw new ConflictException('Укажите название турнира');
      const venues = await tx.venue.findMany({ where: { eventId }, include: { stream: { select: { orgId: true } } } });
      if (!venues.length || venues.some(({ stream }) => stream && stream.orgId !== orgId)) {
        throw new ConflictException('Настройте ковры турнира перед публикацией');
      }
      const bouts = await tx.bout.findMany({ where: { eventId }, select: premiereBoutSelect });
      const venueIds = new Set(venues.map(({ id }) => id));
      for (const bout of bouts) {
        const { venueId, redAthlete, blueAthlete } = bout;
        if (!venueIds.has(venueId)) throw new ConflictException('Проверьте ковры схваток в расписании');
        if (pendingArenaRound(bout, orgId)) continue;
        if (redAthlete?.orgId !== orgId || blueAthlete?.orgId !== orgId || redAthlete.id === blueAthlete.id) {
          throw new ConflictException('Проверьте состав пар. Без обоих участников доступны только ожидающие полуфиналы и медальные схватки из Arena.');
        }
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
    const retired = await this.inOrg(orgId, async (tx) => {
      const [event] = await tx.$queryRaw<Pick<Event, 'startedAt' | 'endedAt' | 'posterPath' | 'partnerLogoPath'>[]>`
        SELECT "startedAt", "endedAt", "posterPath", "partnerLogoPath" FROM "Event"
        WHERE id = ${eventId} AND "orgId" = ${orgId} FOR UPDATE
      `;
      if (!event) throw eventNotFound();
      if (event.startedAt && !event.endedAt) throw new ConflictException('Завершите турнир перед удалением');
      if (event.posterPath) await this.s3.deleteObject(event.posterPath);
      await this.deleteBoutMedia(tx, eventId);
      const venues = await tx.venue.findMany({
        where: { eventId, event: { orgId } }, select: { overlayLogoPath: true, overlayBackgroundPath: true },
      });
      await tx.event.delete({ where: { id: eventId, orgId } });
      return [event.partnerLogoPath, ...venues.flatMap(v => [v.overlayLogoPath, v.overlayBackgroundPath])];
    });
    await Promise.all(retired.filter(Boolean).map(key => this.images.delete(key)));
  }

  saveLayout(access: EventAccess, eventId: string, { preset, panel, tiles }: MultiviewLayoutDto) {
    const { orgId } = access;
    return this.inEvent(access, eventId, async (tx) => {
      const ids = tiles.map(tile => tile.id);
      const count = await tx.venue.count({ where: { eventId, event: { orgId }, id: { in: ids } } });
      if (count !== ids.length) throw new NotFoundException('Ковёр не найден');
      await tx.event.update({
        where: { id: eventId, orgId },
        data: { multiviewLayout: { preset, panel, tiles: tiles.map(({ id, score }) => ({ id, score })) } },
      });
    });
  }

  async venueStreams(access: EventAccess, eventId: string) {
    await this.checkEventOwner(access, eventId);
    const streams = await this.prisma.stream.findMany({
      where: venueStreamScope(access),
      select: { id: true, slug: true, name: true, feedMode: true, isPublic: true, isLive: true, previewImagePath: true },
      orderBy: { slug: 'asc' },
    });
    return streams.map(({ previewImagePath, ...stream }) => ({ ...stream, hasPreview: !!previewImagePath }));
  }

  saveVenue(access: EventAccess, eventId: string, input: StudioVenueInputDto, venueId?: string) {
    return this.inEvent(access, eventId, async (tx) => {
      const locked = venueId && await this.lockedVenue(tx, access, eventId, venueId);
      if (locked && (input.streamId !== undefined || input.quad !== undefined)) {
        throw new ForbiddenException('Только организатор или исполнитель с доступом к трансляции может сменить источник');
      }
      const streamId = input.streamId ?? null;
      const quad = input.quad ?? null;
      if (quad !== null && !streamId) throw new BadRequestException('Для четверти кадра выберите поток');
      if (streamId) {
        const stream = await tx.stream.findUnique({
          where: { id: streamId, ...venueStreamScope(access) },
          select: { feedMode: true },
        });
        if (!stream) throw new NotFoundException('Поток не найден');
        if (quad !== null && stream.feedMode !== 'composite') {
          throw new BadRequestException('Четверть кадра доступна для композитного потока');
        }
      }
      const existing = await tx.venue.findUnique({ where: { eventId_number: { eventId, number: input.number } }, select: { id: true } });
      if (existing && existing.id !== venueId) throw new ConflictException('Ковёр с таким номером уже есть');
      const data = { number: input.number, name: input.name?.trim() || null, ...(!locked && { streamId, quad }) };
      return venueId
        ? tx.venue.update({ where: { id: venueId, eventId }, data, select: { id: true } })
        : tx.venue.create({ data: { ...data, eventId }, select: { id: true } });
    });
  }

  async deleteVenue(access: EventAccess, eventId: string, venueId: string) {
    const retired = await this.inEvent(access, eventId, async (tx) => {
      if (await this.lockedVenue(tx, access, eventId, venueId, true)) {
        throw new ForbiddenException('Нет доступа к трансляции этого ковра');
      }
      if (await tx.bout.findFirst({ where: { venueId }, select: { id: true } })) {
        throw new ConflictException('Перенесите или удалите схватки этого ковра');
      }
      return tx.venue.delete({ where: { id: venueId, eventId }, select: { overlayLogoPath: true, overlayBackgroundPath: true } });
    });
    await Promise.all([retired.overlayLogoPath, retired.overlayBackgroundPath].filter(Boolean).map(key => this.images.delete(key)));
  }

  async saveBout(access: EventAccess, eventId: string, input: StudioBoutInputDto, boutId?: string) {
    const { orgId } = access;
    const refs = [input.red.athlete?.catalogRef, input.blue.athlete?.catalogRef];
    if (refs.some(Boolean)) await this.checkEventOwner(access, eventId);
    const [red, blue] = await Promise.all(refs.map(value => confirmedLink(this.uww, 'athlete', value)));
    return this.inEvent(access, eventId, async (tx, event) => {
      const bout = boutId ? await this.boutForUpdate(tx, orgId, eventId, boutId) : null;
      if (bout?.quickStart) throw new ConflictException('Уточните участников быстрой схватки на пульте «Секретарь»');
      const started = bout && boutStatus(bout) !== 'waiting';
      if (started && bout.venueId !== input.venueId) {
        throw new ConflictException('Ковёр начавшейся схватки изменить нельзя');
      }
      const data = await this.boutData(tx, event, input, access);
      await checkRoster(tx, access, [data.redAthleteId, data.blueAthleteId]);
      if (bout && bout.arenaNumber !== null &&
        (bout.redAthleteId !== data.redAthleteId || bout.blueAthleteId !== data.blueAthleteId)) {
        throw new ConflictException('Измените участников в Arena и повторите импорт расписания');
      }
      if (started && bout.secretaryProfile !== null &&
        (bout.redAthleteId !== data.redAthleteId || bout.blueAthleteId !== data.blueAthleteId)) {
        throw new ConflictException('После старта или записи результата менять участников схватки нельзя');
      }
      if (access.delegated) {
        if (red) await this.ensureExclusive(tx, orgId, eventId, data.redAthleteId);
        if (blue) await this.ensureExclusive(tx, orgId, eventId, data.blueAthleteId);
      }
      await saveLink(tx, orgId, { athleteId: data.redAthleteId }, red, true);
      await saveLink(tx, orgId, { athleteId: data.blueAthleteId }, blue, true);
      const next = bout?.venueId === data.venueId ? bout.sequence : await this.nextSequence(tx, eventId, data.venueId);
      return boutId
        ? tx.bout.update({
          where: { id: boutId, eventId }, data: { ...data, sequence: next, redLabel: null, blueLabel: null },
          select: { id: true },
        })
        : tx.bout.create({ data: { ...data, eventId, sequence: next }, select: { id: true } });
    });
  }

  importBouts(access: EventAccess, eventId: string, input: StudioImportDto) {
    return this.inEvent(access, eventId, async (tx, event) => {
      if (input.bouts.some(b => b.red.athlete?.catalogRef || b.blue.athlete?.catalogRef)) {
        throw new BadRequestException('Подтвердите привязку каждого спортсмена отдельно в профиле');
      }
      const ids = input.bouts.map((_, index) =>
        createHash('sha256').update(`${eventId}/${input.importId}/${index}`).digest('hex'),
      );
      const count = await tx.bout.count({ where: { eventId, id: { in: ids } } });
      if (count === ids.length) return { count };
      if (count) throw new ConflictException('Часть этого импорта уже есть в расписании. Загрузите только недостающие строки');

      const nextSequence = await boutSequence(tx, eventId);
      const rows: Prisma.BoutCreateManyInput[] = [];
      for (const [index, bout] of input.bouts.entries()) {
        try {
          const data = await this.boutData(tx, event, bout, access);
          const sequence = nextSequence(data.venueId);
          rows.push({ ...data, id: ids[index], eventId, sequence });
        } catch (error) {
          if (!(error instanceof HttpException)) throw error;
          throw new ApiException(error.getStatus(), 'STUDIO_IMPORT_ROW_INVALID', `Строка ${index + 2}: ${error.message}`);
        }
      }
      await checkRoster(tx, access, rows.flatMap(row => [row.redAthleteId, row.blueAthleteId]));
      return tx.bout.createMany({ data: rows });
    });
  }

  deleteBout(access: EventAccess, eventId: string, boutId: string) {
    const { orgId } = access;
    return this.inEvent(access, eventId, async (tx) => {
      const bout = await this.boutForUpdate(tx, orgId, eventId, boutId);
      if (bout.quickStart || bout.startedAt || bout.endedAt) throw new ConflictException('Начавшуюся схватку удалить нельзя');
      await this.deleteBoutMedia(tx, eventId, boutId);
      await tx.bout.delete({ where: { id: boutId, eventId } });
    });
  }

  async updateAthlete(access: ParticipantAccess, athleteId: string, input: StudioAthleteInputDto) {
    const { orgId } = access;
    if (input.catalogRef) await this.participant(this.prisma, access, athleteId);
    const link = await confirmedLink(this.uww, 'athlete', input.catalogRef);
    return this.inOrg(orgId, async (tx) => {
      await this.participant(tx, access, athleteId, true);
      const data = athleteData(input);
      const existing = await tx.athlete.findUnique({
        where: { orgId_identityKey: { orgId, identityKey: data.identityKey } }, select: { id: true },
      });
      if (existing && existing.id !== athleteId) throw new ConflictException('Спортсмен с такими данными уже есть');
      await saveLink(tx, orgId, { athleteId }, link);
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

  async getPoster(access: EventAccess, eventId: string) {
    const { orgId, executorAccountId } = access;
    const event = await this.prisma.event.findUnique({ where: { id: eventId, orgId, ...executorFilter(executorAccountId), org: { isActive: true } } });
    if (!event) throw eventNotFound();
    return this.readImage(event.posterPath);
  }

  changePoster(access: EventAccess, eventId: string, file?: Express.Multer.File) {
    const { orgId } = access;
    return this.inEvent(access, eventId, async (tx, event) => {
      const posterPath = await this.changeImage(event.posterPath, `images/event/${eventId}.jpg`, [720, 960], file);
      return tx.event.update({ where: { id: eventId, orgId }, data: { posterPath }, select: { id: true } });
    });
  }

  async getPartnerLogo(access: EventAccess, eventId: string) {
    const { orgId, executorAccountId } = access;
    const event = await this.prisma.event.findUnique({
      where: { id: eventId, orgId, ...executorFilter(executorAccountId), org: { isActive: true } }, select: { partnerLogoPath: true },
    });
    if (!event) throw eventNotFound();
    return this.readImage(event.partnerLogoPath);
  }

  async savePartner(access: EventAccess, eventId: string, input: StudioPartnerInputDto, file?: Express.Multer.File) {
    const { orgId } = access;
    let uploadedPath: string | null = null;
    const { partner, oldPath } = await this.inEvent(access, eventId, async (tx, event) => {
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

  async deletePartner(access: EventAccess, eventId: string): Promise<void> {
    const { orgId } = access;
    const path = await this.inEvent(access, eventId, async (tx, event) => {
      await tx.event.update({
        where: { id: eventId, orgId },
        data: { partnerText: null, partnerLink: null, partnerLogoPath: null },
      });
      return event.partnerLogoPath;
    });
    if (path) await this.images.delete(path);
  }

  async getPhoto(access: ParticipantAccess, athleteId: string) {
    const athlete = await this.participant(this.prisma, access, athleteId);
    return this.readImage(athlete.photoPath);
  }

  changePhoto(access: ParticipantAccess, athleteId: string, file?: Express.Multer.File) {
    const { orgId } = access;
    return this.inOrg(orgId, async (tx) => {
      const athlete = await this.participant(tx, access, athleteId, true);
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
    return inStudioOrg(this.prisma, orgId, run);
  }

  private inEvent<T>(access: EventAccess, eventId: string, run: (tx: Prisma.TransactionClient, event: Event) => Promise<T>) {
    const { orgId, executorAccountId } = access;
    return this.inOrg(orgId, async (tx) => {
      const event = await tx.event.findUnique({ where: { id: eventId, orgId, ...executorFilter(executorAccountId) } });
      if (!event) throw eventNotFound();
      return run(tx, event);
    });
  }

  private async lockedVenue(tx: Prisma.TransactionClient, access: EventAccess, eventId: string, id: string, deleting = false) {
    // Блокировка защищает от удаления ковра одновременно с назначением секретаря.
    if (deleting && access.delegated) {
      await tx.$queryRaw`SELECT id FROM "Venue" WHERE id = ${id} AND "eventId" = ${eventId} FOR UPDATE`;
    }
    const venue = await tx.venue.findUnique({
      where: { id, eventId, event: { orgId: access.orgId } }, select: { streamId: true, secretaryAccountId: true, assignmentVersion: true },
    });
    if (!venue) throw new NotFoundException('Ковёр не найден');
    if (!access.delegated) return false;
    if (deleting && !await tx.event.findUnique({
      where: { id: eventId, orgId: access.orgId, ...executorFilter(access.executorAccountId, true) }, select: { id: true },
    })) {
      const pending = await tx.secretaryInvitation.findFirst({
        where: {
          eventId, event: { orgId: access.orgId }, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() },
          venues: { array_contains: [{ id, version: venue.assignmentVersion }] },
        },
        select: { id: true },
      });
      if (venue.secretaryAccountId || pending) {
        throw new ForbiddenException('Нельзя удалить ковёр с назначением или приглашением секретаря');
      }
    }
    return !!venue.streamId && !await tx.stream.findUnique({
      where: { id: venue.streamId, ...venueStreamScope(access) }, select: { id: true },
    });
  }

  private async venue(tx: Prisma.TransactionClient, eventId: string, venueId: string) {
    const venue = await tx.venue.findUnique({ where: { id: venueId, eventId }, select: { id: true } });
    if (!venue) throw new NotFoundException('Ковёр не найден');
    return venue;
  }

  private async participant(tx: Prisma.TransactionClient, access: ParticipantAccess, athleteId: string, edit = false) {
    const { orgId, eventId, executorAccountId } = access;
    if (access.delegated) {
      const bout = await tx.bout.findFirst({
        where: {
          eventId, event: { orgId, ...executorFilter(executorAccountId), org: { isActive: true } },
          OR: [{ redAthleteId: athleteId }, { blueAthleteId: athleteId }],
        },
        select: { id: true },
      });
      if (!bout) throw new NotFoundException('Спортсмен не найден');
      if (edit) await this.ensureExclusive(tx, orgId, eventId, athleteId);
    }
    return this.athlete(tx, orgId, athleteId);
  }

  private async ensureExclusive(tx: Prisma.TransactionClient, orgId: string, eventId: string, athleteId: string) {
    const shared = await tx.bout.findFirst({
      where: {
        event: { orgId }, eventId: { not: eventId },
        OR: [{ redAthleteId: athleteId }, { blueAthleteId: athleteId }],
      },
      select: { id: true },
    });
    if (shared) throw new ConflictException('Общий профиль спортсмена может изменить только организатор');
  }

  private async athlete(tx: Prisma.TransactionClient, orgId: string, athleteId: string) {
    const athlete = await tx.athlete.findUnique({ where: { id: athleteId, orgId, org: { isActive: true } } });
    if (!athlete) throw new NotFoundException('Спортсмен не найден');
    return athlete;
  }

  private async boutForUpdate(tx: Prisma.TransactionClient, orgId: string, eventId: string, boutId: string) {
    type Pair = Pick<Bout, 'arenaNumber' | 'venueId' | 'sequence' | 'startedAt' | 'endedAt' | 'redAthleteId' | 'blueAthleteId' | 'quickStart'>;
    // После чтения турнира в inEvent могли включить профиль и запустить схватку.
    // Блокируем турнир перед схваткой в том же порядке, что при записи счёта.
    const [bout] = await tx.$queryRaw<(Pair & Pick<Event, 'secretaryProfile'>)[]>`
      WITH tournament AS (
        SELECT id, "secretaryProfile" FROM "Event"
        WHERE id = ${eventId} AND "orgId" = ${orgId} FOR SHARE
      )
      SELECT e."secretaryProfile", b."arenaNumber", b."venueId", b.sequence, b."startedAt", b."endedAt",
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

  private async boutData(tx: Prisma.TransactionClient, event: Event, input: StudioBoutInputDto, access: EventAccess) {
    const { id: venueId } = await this.venue(tx, event.id, input.venueId);
    const scheduledAt = input.localTime ? fromLocalTime(input.localTime, eventTimeFormatter(event.timeZone ?? 'UTC')) : null;
    const redAthleteId = await this.resolveCorner(tx, { ...access, eventId: event.id }, input.red);
    const blueAthleteId = await this.resolveCorner(tx, { ...access, eventId: event.id }, input.blue);
    if (redAthleteId === blueAthleteId) throw new BadRequestException('В красном и синем углах должны быть разные спортсмены');
    return { venueId, scheduledAt, redAthleteId, blueAthleteId, weightClass: input.weightClass?.trim() || null };
  }

  private async resolveCorner(tx: Prisma.TransactionClient, access: ParticipantAccess, { athleteId, athlete }: StudioCornerInputDto) {
    if (athleteId && !athlete) return (await this.participant(tx, access, athleteId)).id;
    if (!athlete || athleteId) throw new BadRequestException('Выберите спортсмена или введите его данные');
    return saveStudioAthlete(tx, access.orgId, athlete);
  }
}
