import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { LEGACY_ACCOUNT_DOMAIN } from '../auth/account-sessions.service';
import { ApiException } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { secretaryEnabled } from './secretary-access-policy';
import { executorFilter } from './studio-event-access';
import {
  SecretaryAccessDto, SecretaryAssignmentsDto, SecretaryInvitationInputDto, SecretaryTransferInputDto,
} from './secretary-access.dto';

const INVITATION_TTL = 24 * 60 * 60 * 1000;
const venueSelect = { id: true, number: true, name: true } satisfies Prisma.VenueSelect;
const eventSelect = {
  id: true, title: true, endedAt: true, secretaryProfile: true, secretaryStartedAt: true,
  org: { select: { name: true, secretaryUntil: true } },
} satisfies Prisma.EventSelect;

type Tx = Prisma.TransactionClient;
type Actor = { actorId: string; byAccount: boolean };
type EventScope = { orgId: string; executorAccountId?: string };
type Organizer = Actor & EventScope;
type Venue = { id: string; number: number; secretaryAccountId: string | null; assignmentVersion: number };
type InvitationVenue = { id: string; version: number };

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function pending() {
  return { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } };
}

function conflict(): never {
  throw new ApiException(HttpStatus.CONFLICT, 'ASSIGNMENT_CHANGED',
    'Назначения изменились. Проверьте ответственных на коврах.');
}

function invitationMissing(): never {
  throw new ApiException(HttpStatus.NOT_FOUND, 'INVITATION_NOT_FOUND',
    'Приглашение недоступно. Проверьте аккаунт и срок действия ссылки.');
}

function limit(limiter: SlidingWindowLimiter, key: string) {
  if (!limiter.tryHit(key)) {
    throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_REQUESTS',
      'Слишком много попыток. Повторите через минуту.');
  }
}

function requireModule(event: Parameters<typeof secretaryEnabled>[0]) {
  if (!secretaryEnabled(event)) {
    throw new ApiException(HttpStatus.CONFLICT, 'SECRETARY_DISABLED',
      'Проверьте подписку и включите профиль борьбы для турнира.');
  }
}

function audit(tx: Tx, eventId: string, actor: Actor, kind: string, details: Prisma.InputJsonObject) {
  const actorType = actor.byAccount ? 'account' : 'organization';
  return tx.secretaryAudit.create({
    data: { eventId, actorId: actor.actorId, kind, details: { ...details, actorType } },
  });
}

async function profileLocked(tx: Tx, eventId: string, orgId: string, secretaryStartedAt: Date | null) {
  if (secretaryStartedAt) return true;
  return !!await tx.bout.findFirst({
    where: {
      eventId, event: { orgId }, venue: { eventId },
      OR: [
        { startedAt: { not: null } }, { endedAt: { not: null } },
        { scoreActions: { some: { kind: { in: ['start', 'finish'] } } } },
      ],
    },
    select: { id: true },
  });
}

// Порядок блокировок совпадает с записью счёта. Для нескольких ковров
// сортировка по ID одинакова даже у приглашений с пересекающимися списками.
async function lock(tx: Tx, { orgId, executorAccountId }: EventScope, eventId: string, ids?: string[]) {
  const venues: Venue[] = ids?.length === 0 ? [] : await tx.$queryRaw<Venue[]>`
    SELECT v.id, v.number, v."secretaryAccountId", v."assignmentVersion"
    FROM "Venue" v JOIN "Event" e ON e.id = v."eventId"
    JOIN "Organization" o ON o.id = e."orgId"
    WHERE e.id = ${eventId} AND o.id = ${orgId} AND o."isActive" AND e."endedAt" IS NULL
      ${ids ? Prisma.sql`AND v.id IN (${Prisma.join(ids)})` : Prisma.empty}
    ORDER BY v.id FOR NO KEY UPDATE OF v
  `;
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Event" WHERE id = ${eventId} AND "orgId" = ${orgId} AND "endedAt" IS NULL
    FOR NO KEY UPDATE
  `;
  if (!locked) throw new NotFoundException('Турнир недоступен');
  const event = await tx.event.findUnique({
    where: { id: eventId, orgId, ...executorFilter(executorAccountId, true), org: { isActive: true } }, select: eventSelect,
  });
  if (!event) throw new NotFoundException('Турнир недоступен');
  return { event, venues };
}

async function assign(tx: Tx, orgId: string, eventId: string, venues: Venue[], accountId: string | null) {
  if (!venues.length) return [];
  const result = await tx.venue.updateMany({
    where: { eventId, event: { orgId, endedAt: null, org: { isActive: true } }, id: { in: venues.map(v => v.id) } },
    data: { secretaryAccountId: accountId, assignmentVersion: { increment: 1 } },
  });
  if (result.count !== venues.length) conflict();
  return venues.map(v => ({
    venueId: v.id, previousAccountId: v.secretaryAccountId, accountId, assignmentVersion: v.assignmentVersion + 1,
  }));
}

@Injectable()
export class SecretaryAccessService {
  private readonly reauth = new SlidingWindowLimiter(15, 60_000);
  private readonly deliveries = new SlidingWindowLimiter(3, 60_000);
  private readonly activations = new SlidingWindowLimiter(10, 60_000);

  constructor(private readonly prisma: PrismaService, private readonly mail: MailService) {}

  async list({ orgId, executorAccountId }: Organizer, eventId: string): Promise<SecretaryAccessDto> {
    return this.prisma.$transaction(async tx => {
      const event = await tx.event.findUnique({
        where: { id: eventId, orgId, ...executorFilter(executorAccountId, true), org: { isActive: true } },
        select: {
          ...eventSelect,
          venues: {
            orderBy: { number: 'asc' },
            select: {
              ...venueSelect, assignmentVersion: true, secretaryAccountId: true,
              secretaryAccount: { select: { displayName: true } },
            },
          },
        },
      });
      if (!event) throw new NotFoundException('Турнир не найден');
      const locked = await profileLocked(tx, eventId, orgId, event.secretaryStartedAt);
      const ended = !!event.endedAt;
      const versions = new Map(event.venues.map(v => [v.id, v.assignmentVersion]));
      const rows = await tx.secretaryInvitation.findMany({
        where: {
          eventId, event: { orgId }, revokedAt: null,
          OR: [{ acceptedAt: { not: null } }, { expiresAt: { gt: new Date() } }],
        },
        select: { id: true, email: true, venues: true, expiresAt: true, acceptedById: true },
        orderBy: { createdAt: 'desc' },
      });
      const accountIds = rows.flatMap(row => row.acceptedById ? [row.acceptedById] : []);
      const contacts = await tx.account.findMany({
        where: { id: { in: accountIds }, emailVerifiedAt: { not: null } },
        select: { id: true, email: true, displayName: true }, orderBy: { displayName: 'asc' },
      });
      return {
        eventId, title: event.title || 'Турнир без названия', secretaryProfile: event.secretaryProfile,
        secretaryUntil: event.org.secretaryUntil?.toISOString() ?? null, ended, locked,
        enabled: !ended && secretaryEnabled(event),
        canActivate: !ended && !locked && !!event.org.secretaryUntil && event.org.secretaryUntil > new Date(),
        venues: event.venues.map(({ secretaryAccount, ...v }) => ({
          ...v, secretaryName: secretaryAccount?.displayName ?? null,
        })),
        invitations: ended ? [] : rows.filter(row => !row.acceptedById).map(row => {
          const targets = row.venues as InvitationVenue[];
          return {
            id: row.id, email: row.email, expiresAt: row.expiresAt.toISOString(), venueIds: targets.map(v => v.id),
            status: targets.every(v => versions.get(v.id) === v.version) ? 'pending' as const : 'conflict' as const,
          };
        }),
        secretaries: contacts.map(({ id, ...contact }) => ({ accountId: id, ...contact })),
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async assignments(accountId: string): Promise<SecretaryAssignmentsDto> {
    const assigned = { secretaryAccountId: accountId };
    const events = await this.prisma.event.findMany({
      where: { endedAt: null, org: { isActive: true }, venues: { some: assigned } },
      select: {
        ...eventSelect, publishedAt: true,
        venues: { where: assigned, select: venueSelect, orderBy: { number: 'asc' } },
      },
      orderBy: { startsOn: 'desc' },
    });
    return {
      items: events.filter(e => e.venues.length && secretaryEnabled(e)).map(e => ({
        eventId: e.id, title: e.title || 'Турнир без названия', orgName: e.org.name, isPublished: !!e.publishedAt,
        venues: e.publishedAt ? e.venues : [],
      })),
    };
  }

  async setProfile(actor: Organizer, eventId: string, profile: 'greco-roman-v1' | null) {
    const { orgId } = actor;
    await this.prisma.$transaction(async tx => {
      const { event, venues } = await lock(tx, actor, eventId);
      if (profile && (!event.org.secretaryUntil || event.org.secretaryUntil <= new Date())) {
        throw new ApiException(HttpStatus.CONFLICT, 'SECRETARY_SUBSCRIPTION_REQUIRED',
          'Для подключения профиля нужна действующая подписка.');
      }
      if (event.secretaryProfile === profile) return;
      if (await profileLocked(tx, eventId, orgId, event.secretaryStartedAt)) {
        throw new ApiException(HttpStatus.CONFLICT, 'SECRETARY_PROFILE_LOCKED',
          'После первой схватки менять профиль нельзя.');
      }
      const changes = await assign(tx, orgId, eventId, venues.filter(v => v.secretaryAccountId), null);
      await tx.secretaryInvitation.updateMany({
        where: { eventId, event: { orgId }, revokedAt: null }, data: { revokedAt: new Date() },
      });
      await tx.event.update({ where: { id: eventId, orgId }, data: { secretaryProfile: profile } });
      await audit(tx, eventId, actor, 'profile', { previous: event.secretaryProfile, profile, changes });
    });
  }

  private async confirm(actor: Organizer, eventId: string, password: string) {
    const owner = actor.byAccount && !actor.executorAccountId;
    const event = await this.prisma.event.findUnique({
      where: {
        id: eventId, orgId: actor.orgId, endedAt: null, ...executorFilter(actor.executorAccountId, true),
        org: { isActive: true, ownerAccountId: owner ? actor.actorId : undefined },
      },
      select: {
        ...(actor.executorAccountId && {
          executors: {
            where: { executor: { accountId: actor.executorAccountId, orgId: actor.orgId }, canAssignSecretaries: true },
            select: { executor: { select: { account: { select: { passwordHash: true } } } } },
            take: 1,
          },
        }),
        org: { select: {
          id: true, passwordHash: !actor.byAccount, ownerAccount: owner ? { select: { passwordHash: true } } : false,
        } },
      },
    });
    if (!event) throw new NotFoundException('Турнир недоступен');
    limit(this.reauth, actor.actorId);
    const hash = actor.executorAccountId ? event.executors?.[0]?.executor.account?.passwordHash
      : actor.byAccount ? event.org.ownerAccount?.passwordHash : event.org.passwordHash;
    if (!hash || !await bcrypt.compare(password, hash)) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'REAUTH_REQUIRED', 'Проверьте пароль, с которым вы вошли.');
    }
  }

  async invite(actor: Organizer, eventId: string, input: SecretaryInvitationInputDto) {
    const { orgId } = actor;
    const email = input.email.trim().toLowerCase();
    if (email.endsWith(LEGACY_ACCOUNT_DOMAIN)) throw new BadRequestException('Укажите адрес электронной почты');
    await this.confirm(actor, eventId, input.password);
    if (!this.mail.canSendToRecipient()) throw new ServiceUnavailableException('Отправка писем временно недоступна');
    const token = randomBytes(32).toString('base64url');
    const link = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    link.hash = new URLSearchParams({ secretaryInvitation: token }).toString();
    const { id, numbers, title } = await this.prisma.$transaction(async tx => {
      const { event, venues } = await lock(tx, actor, eventId, input.venueIds);
      if (venues.length !== input.venueIds.length) throw new NotFoundException('Ковёр не найден');
      requireModule(event);
      limit(this.deliveries, email);
      const replaced = await tx.secretaryInvitation.updateManyAndReturn({
        where: { eventId, event: { orgId }, email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() }, select: { id: true },
      });
      const targets = venues.map(v => ({ id: v.id, version: v.assignmentVersion }));
      const invitation = await tx.secretaryInvitation.create({
        data: {
          eventId, email, venues: targets, tokenHash: digest(token), actorId: actor.actorId,
          expiresAt: new Date(Date.now() + INVITATION_TTL),
        },
        select: { id: true },
      });
      await audit(tx, eventId, actor, 'invite', {
        invitationId: invitation.id, targets, replaced: replaced.map(r => r.id),
      });
      return { id: invitation.id, numbers: venues.map(v => v.number).sort((a, b) => a - b), title: event.title };
    });
    const registration = input.createAccount ? ' Если аккаунта ещё нет, зарегистрируйтесь и подтвердите почту.' : '';
    const sent = await this.mail.sendTo(email, 'Приглашение секретаря Лига Лайв', [
      `Вас приглашают вести счёт на турнире «${title}». Номера ковров — ${numbers.join(', ')}.`,
      `Войдите под адресом получателя.${registration} Подтвердите приглашение в профиле в течение 24 часов.`,
      link.toString(),
    ].join('\n'));
    if (!sent) {
      await this.prisma.$transaction(async tx => {
        const closed = await tx.secretaryInvitation.updateMany({
          where: { id, eventId, event: { orgId }, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
        });
        if (closed.count) await audit(tx, eventId, actor, 'delivery_failed', { invitationId: id });
      });
      throw new ServiceUnavailableException('Не удалось отправить приглашение. Повторите попытку.');
    }
  }

  async cancel(actor: Organizer, eventId: string, id: string) {
    await this.prisma.$transaction(async tx => {
      await lock(tx, actor, eventId, []);
      const [row] = await tx.secretaryInvitation.updateManyAndReturn({
        where: { id, eventId, event: { orgId: actor.orgId }, ...pending() },
        data: { revokedAt: new Date() }, select: { venues: true },
      });
      if (!row) invitationMissing();
      await audit(tx, eventId, actor, 'cancel', { invitationId: id, targets: row.venues });
    });
  }

  async accept(account: { id: string; email: string }, token: string) {
    limit(this.activations, account.id);
    const identity = { email: account.email, tokenHash: digest(token) };
    return this.prisma.$transaction(async tx => {
      const row = await tx.secretaryInvitation.findFirst({
        where: { ...identity, ...pending(), event: { endedAt: null, org: { isActive: true } } },
        select: { id: true, eventId: true, event: { select: { orgId: true } }, venues: true },
      });
      if (!row) invitationMissing();
      const { eventId, event: { orgId } } = row;
      const targets = row.venues as InvitationVenue[];
      const { event, venues } = await lock(tx, { orgId }, eventId, targets.map(v => v.id));
      const result = await tx.secretaryInvitation.updateMany({
        where: { id: row.id, eventId, event: { orgId }, ...identity, ...pending() },
        data: { acceptedAt: new Date(), acceptedById: account.id },
      });
      if (!result.count || !secretaryEnabled(event)) invitationMissing();
      const versions = new Map(venues.map(v => [v.id, v.assignmentVersion]));
      if (!targets.length || targets.length !== venues.length || targets.some(v => versions.get(v.id) !== v.version)) {
        conflict();
      }
      const changes = await assign(tx, orgId, eventId, venues, account.id);
      await audit(tx, eventId, { actorId: account.id, byAccount: true }, 'accept', { invitationId: row.id, changes });
      return { eventId };
    });
  }

  async transfer(actor: Organizer, eventId: string, venueId: string, input: SecretaryTransferInputDto) {
    const { orgId } = actor;
    const { accountId, assignmentVersion, password } = input;
    if (accountId) await this.confirm(actor, eventId, password);
    await this.prisma.$transaction(async tx => {
      const { event, venues } = await lock(tx, actor, eventId, [venueId]);
      if (!venues.length) throw new NotFoundException('Ковёр не найден');
      if (accountId) {
        requireModule(event);
        const accepted = await tx.secretaryInvitation.findFirst({
          where: { eventId, event: { orgId }, acceptedById: accountId, acceptedAt: { not: null }, revokedAt: null },
          select: { id: true },
        });
        if (!accepted || !await tx.account.findUnique({
          where: { id: accountId, emailVerifiedAt: { not: null } }, select: { id: true },
        })) throw new NotFoundException('Секретарь не найден');
      }
      if (venues[0].assignmentVersion !== assignmentVersion) conflict();
      if (venues[0].secretaryAccountId === accountId) return;
      const changes = await assign(tx, orgId, eventId, venues, accountId);
      await audit(tx, eventId, actor, accountId ? 'transfer' : 'reclaim', { changes });
    });
  }

  async revoke(actor: Organizer, eventId: string, accountId: string) {
    const { orgId } = actor;
    await this.prisma.$transaction(async tx => {
      const { venues } = await lock(tx, actor, eventId);
      const accepted = await tx.secretaryInvitation.findFirst({
        where: { eventId, event: { orgId }, acceptedById: accountId, acceptedAt: { not: null }, revokedAt: null },
        select: { email: true },
      });
      if (!accepted) throw new NotFoundException('Секретарь не найден');
      const changes = await assign(tx, orgId, eventId, venues.filter(v => v.secretaryAccountId === accountId), null);
      await tx.secretaryInvitation.updateMany({
        where: {
          eventId, event: { orgId }, revokedAt: null,
          OR: [{ acceptedById: accountId }, { email: accepted.email, acceptedAt: null }],
        },
        data: { revokedAt: new Date() },
      });
      await audit(tx, eventId, actor, 'revoke', { accountId, changes });
    });
  }
}
