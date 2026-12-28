import {
  BadRequestException, ConflictException, HttpStatus, Injectable, NotFoundException, Optional,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { normalizeAccountPublicId } from '../auth/account-public-id';
import { LEGACY_ACCOUNT_DOMAIN } from '../auth/account-identity';
import { personalAccount, publicAccount, requireInvitations } from '../auth/invitations';
import { ApiException } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  StudioAccessDto, StudioExecutorAcceptDto, StudioExecutorAcceptedDto, StudioExecutorInboxDto,
  StudioExecutorInputDto, StudioExecutorLinkDto, StudioExecutorPatchDto, StudioExecutorUpdatedDto,
} from './studio-event.dto';
import {
  activate, audit, changeRights, close, grants, lockEvents, member, missingInvitation, organizer,
  pendingSecretaries, selection, validateRequest, type Person, type Tx,
} from './studio-executor-access';
import { inStudioOrg } from './studio-transaction';

const LINK_TTL = 24 * 60 * 60 * 1000;
type Member = Awaited<ReturnType<typeof member>>;
type Delivery = {
  response: StudioExecutorLinkDto;
  mail?: { id: string; orgId: string; actorId: string; executorId: string; email: string; link: string; tokenHash: string };
};

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function requireOrg(orgId: string) {
  if (!orgId) throw new UnauthorizedException('Сессия организации не найдена');
}

function requirePerson(person: Person) {
  if (person.email.toLowerCase().endsWith(LEGACY_ACCOUNT_DOMAIN)) throw missingInvitation();
}

// Открытую ссылку можно предъявить только целиком. ID из списка не заменяет её токен.
function invitationFilter(person: Person, body: StudioExecutorAcceptDto): Prisma.ExecutorInvitationWhereInput {
  requirePerson(person);
  if (!!body.token === !!body.invitationId) throw new BadRequestException('Укажите одно приглашение');
  return body.token
    ? { tokenHash: digest(body.token), OR: [{ email: null }, { email: person.email }] }
    : { id: body.invitationId, OR: [{ targetId: person.id }, { email: person.email, tokenHash: { not: null } }] };
}

function pending(orgId?: string) {
  return { orgId, org: { isActive: true }, accountId: null, expiresAt: { gt: new Date() } };
}

async function recipient(tx: Tx, input: StudioExecutorInputDto, previous?: Member) {
  if (input.publicId !== undefined && input.email !== undefined) throw new BadRequestException('Выберите ID или почту');
  if (input.email !== undefined) {
    if (input.email.endsWith(LEGACY_ACCOUNT_DOMAIN)) throw new BadRequestException('Укажите личную почту');
    return { email: input.email, targetId: null };
  }
  const previousId = previous?.invitation?.targetId;
  if (input.publicId !== undefined || previousId) {
    const publicId = normalizeAccountPublicId(input.publicId);
    if (input.publicId !== undefined && !publicId) throw new BadRequestException('Проверьте ID аккаунта');
    const target = await tx.account.findUnique({
      where: { ...(publicId ? { publicId } : { id: previousId }), ...publicAccount }, select: { id: true },
    });
    if (!target) throw new NotFoundException('Профиль не найден');
    return { email: null, targetId: target.id };
  }
  // Старые клиенты не присылают адресата при редактировании. Не превращаем адресное приглашение в открытое.
  return { email: previous?.invitation?.email ?? null, targetId: null };
}

@Injectable()
export class StudioExecutorService {
  private readonly senderLimit = new SlidingWindowLimiter(60, 60_000);
  private readonly recipientLimit = new SlidingWindowLimiter(3, 60_000);

  constructor(private readonly prisma: PrismaService, @Optional() private readonly mail?: MailService) {}

  private limit(limiter: SlidingWindowLimiter, key: string) {
    if (!limiter.tryHit(key)) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_REQUESTS', 'Слишком много приглашений. Повторите позже.');
    }
  }

  async list(orgId: string): Promise<StudioAccessDto> {
    requireOrg(orgId);
    const where = { orgId, org: { isActive: true } };
    return this.prisma.$transaction(async tx => {
      const org = await tx.organization.findUnique({ where: { id: orgId, isActive: true }, select: { name: true } });
      if (!org) throw new NotFoundException('Организация не найдена');
      const executors = await tx.studioExecutor.findMany({
        where, orderBy: [{ nickname: 'asc' }, { id: 'asc' }],
        select: {
          id: true, nickname: true, accountId: true, expiresAt: true, version: true,
          invitation: { select: { targetId: true, email: true, requestedById: true } }, ...grants,
        },
      });
      const events = await tx.event.findMany({
        where, select: { id: true, title: true, startsOn: true, createdAt: true }, orderBy: { id: 'desc' },
      });
      const streams = await tx.stream.findMany({
        where, select: { id: true, name: true, slug: true, isPublic: true }, orderBy: { slug: 'asc' },
      });
      const ids = [...new Set(executors.map(e =>
        e.accountId ?? e.invitation?.targetId ?? e.invitation?.requestedById).filter(Boolean))];
      const accounts = await tx.account.findMany({
        where: { id: { in: ids } }, select: { id: true, displayName: true, publicId: true },
      });
      const people = new Map(accounts.map(({ id, ...person }) => [id, person]));
      const counts = await tx.secretaryInvitation.groupBy({
        by: ['actorId', 'eventId'], where: { ...pendingSecretaries(orgId), actorId: { in: ids } }, _count: true,
      });
      const pendingByActor = new Map<string, { eventId: string; count: number }[]>();
      for (const { actorId, eventId, _count } of counts) {
        const group = pendingByActor.get(actorId) ?? [];
        group.push({ eventId, count: _count });
        pendingByActor.set(actorId, group);
      }
      return {
        orgName: org.name,
        executors: executors.map(({ invitation, expiresAt, streams, ...row }) => {
          const person = people.get(row.accountId ?? invitation?.targetId);
          const requestedBy = people.get(invitation?.requestedById);
          return {
            ...row, displayName: person?.displayName ?? null, publicId: person?.publicId,
            expiresAt: expiresAt?.toISOString() ?? null, streamIds: streams.map(s => s.streamId),
            ...(invitation && {
              invitationType: invitation.targetId ? 'publicId' as const : invitation.email ? 'email' as const : 'open' as const,
              email: invitation.email ?? undefined, requestedBy,
            }),
            ...(row.accountId && { pendingSecretaryInvitations: pendingByActor.get(row.accountId) }),
          };
        }),
        events: events.map(({ id, title, startsOn, createdAt }) => ({
          id, title, startsOn: (startsOn ?? createdAt).toISOString().slice(0, 10), datesPending: !startsOn,
        })),
        streams,
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  private async issue(
    tx: Tx, orgId: string, input: StudioExecutorInputDto, actorId: string, previous?: Member,
  ): Promise<Delivery> {
    this.limit(this.senderLimit, orgId);
    const { email, targetId } = await recipient(tx, input, previous);
    if (email && !this.mail?.canSendToRecipient()) throw new ServiceUnavailableException('Отправка писем временно недоступна');
    if (targetId || email) this.limit(this.recipientLimit, digest(targetId || email));
    const { events, streams } = await selection(tx, orgId, input, previous);
    const expiresAt = new Date(Date.now() + LINK_TTL);
    const { nickname } = input;
    if (email || targetId) {
      // Перевыпуск одному адресату заменяет старое приглашение и через POST.
      await tx.studioExecutor.deleteMany({
        where: {
          orgId, accountId: null, ...(previous && { id: { not: previous.id } }),
          invitation: { is: { email, targetId } },
        },
      });
    }
    const { id: executorId } = previous
      ? await tx.studioExecutor.update({
        where: { id: previous.id, orgId }, select: { id: true },
        data: {
          nickname, expiresAt, version: { increment: 1 }, invitation: { delete: true },
          events: { deleteMany: {}, create: events }, streams: { deleteMany: {}, create: streams },
        },
      })
      : await tx.studioExecutor.create({
        data: { orgId, nickname, expiresAt, events: { create: events }, streams: { create: streams } },
        select: { id: true },
      });
    const issuedAtRevision = await audit(tx, orgId, executorId, actorId, targetId, previous ? 'reissue' : 'invite',
      { events, streams }, previous);
    const token = randomBytes(32).toString('base64url');
    const tokenHash = digest(token);
    const { id } = await tx.executorInvitation.create({
      data: {
        executorId, actorId, email, targetId, tokenHash: email || targetId ? null : tokenHash,
        issuedAtRevision, eventCount: events.length, streamCount: streams.length,
      },
      select: { id: true },
    });
    const response = { id: events[0]?.eventId ?? executorId, expiresAt: expiresAt.toISOString() };
    if (targetId) return { response };
    const link = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    link.hash = new URLSearchParams({ executorInvitation: token, nickname }).toString();
    if (!email) return { response: { ...response, link: link.href } };
    return { response, mail: { id, orgId, executorId, actorId, email, tokenHash, link: link.href } };
  }

  private async deliver({ response, mail }: Delivery) {
    if (!mail) return response;
    const { id, orgId, executorId, actorId, email, tokenHash, link } = mail;
    // Не держим блокировку организации при отправке. До успеха SMTP принять письмо нельзя и из профиля.
    const sent = await this.mail.sendTo(email, 'Приглашение исполнителя Лига Лайв',
      'Войдите или зарегистрируйтесь с этим адресом и подтвердите приглашение в течение 24 часов.\n' + link);
    await inStudioOrg(this.prisma, orgId, async tx => {
      const row = await member(tx, orgId, executorId);
      if (row.invitation?.id !== id) throw missingInvitation();
      if (!sent) return close(tx, row, actorId, 'failed');
      await tx.executorInvitation.update({ where: { id, executor: { orgId } }, data: { tokenHash } });
    });
    if (!sent) throw new ServiceUnavailableException('Не удалось отправить приглашение. Повторите позже.');
    return response;
  }

  async invite(orgId: string, input: StudioExecutorInputDto, actorId = orgId) {
    requireInvitations();
    requireOrg(orgId);
    const issued = await inStudioOrg(this.prisma, orgId, async tx => {
      await organizer(tx, orgId, actorId);
      return this.issue(tx, orgId, input, actorId);
    });
    return this.deliver(issued);
  }

  async update(orgId: string, id: string, input: StudioExecutorPatchDto, actorId = orgId): Promise<StudioExecutorUpdatedDto> {
    requireOrg(orgId);
    const replacement = await inStudioOrg(this.prisma, orgId, async tx => {
      await organizer(tx, orgId, actorId);
      const current = await member(tx, orgId, id, input.version);
      if (!current.accountId) {
        requireInvitations();
        return this.issue(tx, orgId, input, actorId, current);
      }
      if (input.createDraft ||
          input.streamIds?.some(id => !current.streams.some(s => s.streamId === id)) ||
          input.events?.some(e => !current.events.some(old => old.eventId === e.eventId &&
            (!e.canAssignSecretaries || old.canAssignSecretaries) && (!e.canUseAssistant || old.canUseAssistant)))) {
        requireInvitations();
      }
      if (input.publicId !== undefined || input.email !== undefined) throw new BadRequestException('Исполнителя нельзя заменить');
      const { events, streams } = await selection(tx, orgId, input, current);
      await changeRights(tx, current, actorId, 'update', { events, streams });
      await tx.studioExecutor.update({
        where: { id, orgId },
        data: {
          nickname: input.nickname, version: { increment: 1 },
          events: { deleteMany: {}, create: events }, streams: { deleteMany: {}, create: streams },
        },
      });
      return null;
    });
    return replacement ? { invitation: await this.deliver(replacement) } : {};
  }

  async remove(orgId: string, id: string, version: number, actorId = orgId, kind: 'remove' | 'reject' = 'remove') {
    requireOrg(orgId);
    await inStudioOrg(this.prisma, orgId, async tx => {
      await organizer(tx, orgId, actorId);
      const current = await member(tx, orgId, id, version);
      if (kind === 'reject' && (!current.invitation?.requestedById || current.expiresAt <= new Date())) {
        throw missingInvitation();
      }
      await close(tx, current, actorId, kind);
    });
  }

  // Старый маршрут не указывает человека. Не отзываем чужой доступ при нескольких исполнителях.
  async revoke(orgId: string, eventId: string, actorId = orgId) {
    requireOrg(orgId);
    await inStudioOrg(this.prisma, orgId, async tx => {
      await organizer(tx, orgId, actorId);
      await lockEvents(tx, orgId, [eventId]);
      const rows = await tx.executorEvent.findMany({
        where: { eventId, executor: { orgId } }, select: { executorId: true }, take: 2,
      });
      if (rows.length > 1) throw new ConflictException('Выберите исполнителя в разделе «Доступы»');
      if (!rows.length) return;
      const id = rows[0].executorId;
      const current = await member(tx, orgId, id);
      if (!current.accountId || (current.events.length === 1 && !current.streams.length)) {
        return close(tx, current, actorId, 'revoke');
      }
      const events = current.events.filter(e => e.eventId !== eventId);
      await changeRights(tx, current, actorId, 'revoke', { events, streams: current.streams });
      await tx.studioExecutor.update({
        where: { id, orgId }, data: { events: { deleteMany: { eventId } }, version: { increment: 1 } },
      });
    });
  }

  async inbox(person: Person): Promise<StudioExecutorInboxDto> {
    requirePerson(person);
    const [invitations, assignments] = await this.prisma.$transaction([
      this.prisma.executorInvitation.findMany({
        where: {
          executor: pending(),
          OR: [{ targetId: person.id }, { email: person.email, tokenHash: { not: null } }, { requestedById: person.id }],
        },
        orderBy: { issuedAtRevision: 'desc' },
        select: {
          id: true, requestedById: true, executor: { select: {
            orgId: true, nickname: true, expiresAt: true, org: { select: { name: true } },
            events: { select: {
              canAssignSecretaries: true, canUseAssistant: true, event: { select: { id: true, title: true, orgId: true } },
            } },
            streams: { select: { stream: { select: { id: true, name: true, slug: true, orgId: true } } } },
          } },
        },
      }),
      this.prisma.studioExecutor.findMany({
        where: { accountId: person.id, org: { isActive: true } },
        select: { id: true, version: true, org: { select: { name: true } } }, orderBy: { org: { name: 'asc' } },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    return {
      assignments: assignments.map(({ org, ...row }) => ({ ...row, orgName: org.name })),
      invitations: invitations.map(({ id, requestedById, executor: row }) => ({
        id, orgName: row.org.name, expiresAt: row.expiresAt.toISOString(),
        status: requestedById ? 'requested' : 'pending',
        // Заявка по ссылке не даёт доступа к закрытым названиям до подтверждения организатором.
        nickname: requestedById ? '' : row.nickname,
        events: requestedById ? [] : row.events.filter(e => e.event.orgId === row.orgId)
          .map(({ event, canAssignSecretaries, canUseAssistant }) => ({
            id: event.id, title: event.title, canAssignSecretaries, canUseAssistant,
          })),
        streams: requestedById ? [] : row.streams.filter(s => s.stream.orgId === row.orgId)
          .map(({ stream }) => ({ id: stream.id, name: stream.name || '/' + stream.slug })),
      })),
    };
  }

  private async lookup(filter: Prisma.ExecutorInvitationWhereInput) {
    const invite = await this.prisma.executorInvitation.findFirst({
      where: { ...filter, executor: pending() },
      select: {
        id: true, email: true, targetId: true,
        executor: { select: { id: true, orgId: true, expiresAt: true, org: { select: { name: true } } } },
      },
    });
    if (!invite) throw missingInvitation();
    return invite;
  }

  async preview(person: Person, body: StudioExecutorAcceptDto) {
    requireInvitations();
    const { email, targetId, executor } = await this.lookup(invitationFilter(person, body));
    const account = await this.prisma.account.findUnique({
      where: { id: person.id, ...personalAccount }, select: { displayName: true, publicId: true },
    });
    if (!account) throw missingInvitation();
    return { ...account, orgName: executor.org.name, expiresAt: executor.expiresAt.toISOString(), open: !email && !targetId };
  }

  private async respond<T>(filter: Prisma.ExecutorInvitationWhereInput, run: (tx: Tx, row: Member) => Promise<T>) {
    const { id, executor } = await this.lookup(filter);
    return inStudioOrg(this.prisma, executor.orgId, async tx => {
      // Ссылка могла быть отозвана, перевыпущена или погашена, пока ждали блокировку.
      const current = await tx.executorInvitation.findUnique({
        where: { id, AND: filter, executor: pending(executor.orgId) }, select: { executorId: true },
      });
      if (!current) throw missingInvitation();
      return run(tx, await member(tx, executor.orgId, current.executorId));
    });
  }

  async accept(person: Person, body: StudioExecutorAcceptDto): Promise<StudioExecutorAcceptedDto> {
    requireInvitations();
    return this.respond<StudioExecutorAcceptedDto>(invitationFilter(person, body), async (tx, row) => {
      const { invitation, orgId } = row;
      if (!invitation.targetId && !invitation.email) {
        if (!body.requestAccess) {
          throw new ConflictException('Откройте приглашение на сайте и нажмите «Отправить заявку».');
        }
        await validateRequest(tx, row, person.id);
        await tx.executorInvitation.update({
          where: { id: invitation.id, executor: { orgId } }, data: { requestedById: person.id, tokenHash: null },
        });
        await tx.studioExecutor.update({ where: { id: row.id, orgId }, data: { version: { increment: 1 } } });
        await audit(tx, orgId, row.id, person.id, person.id, 'request', row);
        return { id: invitation.id, section: 'requested' };
      }
      if (body.requestAccess) {
        throw new ConflictException('Это адресное приглашение. Откройте его заново и проверьте права перед принятием.');
      }
      await activate(tx, row, person.id, person.id);
      if (!row.events.length) return { id: row.streams[0].streamId, section: 'channels' };
      const id = row.events[0].eventId;
      return row.events.length > 1 ? { id, section: 'events' } : { id };
    });
  }

  async dismiss(person: Person, invitationId: string, action: 'decline' | 'withdraw') {
    requirePerson(person);
    const filter = action === 'withdraw' ? { id: invitationId, requestedById: person.id } : invitationFilter(person, { invitationId });
    return this.respond(filter, (tx, row) => close(tx, row, person.id, action));
  }

  async approve(orgId: string, id: string, version: number, actorId: string) {
    requireInvitations();
    requireOrg(orgId);
    await inStudioOrg(this.prisma, orgId, async tx => {
      await organizer(tx, orgId, actorId);
      const current = await member(tx, orgId, id, version);
      if (!current.invitation?.requestedById) throw missingInvitation();
      await activate(tx, current, current.invitation.requestedById, actorId);
    });
  }

  async leave(accountId: string, id: string, version: number) {
    const row = await this.prisma.studioExecutor.findUnique({
      where: { id, accountId, org: { isActive: true } }, select: { orgId: true },
    });
    if (!row) throw new NotFoundException('Доступ не найден');
    await inStudioOrg(this.prisma, row.orgId, async tx => {
      const current = await member(tx, row.orgId, id, version);
      if (current.accountId !== accountId) throw new NotFoundException('Доступ не найден');
      await close(tx, current, accountId, 'leave');
    });
  }
}
