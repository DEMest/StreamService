import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { LEGACY_ACCOUNT_DOMAIN } from '../auth/account-identity';
import { normalizeAccountPublicId } from '../auth/account-public-id';
import { personalAccount, publicAccount, requireInvitations } from '../auth/invitations';
import { version as consentVersion } from '../common/legal-version.json';
import { ApiException } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { secretaryEnabled, secretarySelect, secretaryUntil } from './secretary-access-policy';
import { executorFilter } from './studio-event-access';
import {
  SecretaryAccessDto, SecretaryAssignmentsDto, SecretaryInvitationInputDto, SecretaryInvitationLinkDto,
  SecretaryTransferInputDto,
} from './secretary-access.dto';

const INVITATION_TTL = 24 * 60 * 60 * 1000;
const venueSelect = { id: true, number: true, name: true } satisfies Prisma.VenueSelect;
const eventSelect = {
  id: true, title: true, endedAt: true, secretaryProfile: true, secretaryStartedAt: true,
  org: { select: { name: true, ...secretarySelect.org.select, ownerAccountId: true } },
} satisfies Prisma.EventSelect;

type Tx = Prisma.TransactionClient;
type Actor = { actorId: string; byAccount: boolean };
type EventScope = { orgId: string; executorAccountId?: string };
type Organizer = Actor & EventScope;
type Venue = { id: string; number: number; secretaryAccountId: string | null; assignmentVersion: number };
type InvitationVenue = { id: string; version: number };
type Recipient = { id: string; email: string };
type InvitationResponse = { kind: 'apply' | 'accept'; account: Recipient } | { kind: 'approve'; actor: Organizer };
const DELIVERY_PENDING = 'sending:';
const current = {
  ...personalAccount, consentAt: { not: null }, consentVersion,
} satisfies Prisma.AccountWhereInput;
const activeEvent = { endedAt: null, org: { isActive: true } };
const inboxSelect = {
  id: true, expiresAt: true, venues: true, openLink: true, targetAccountId: true,
  event: { select: { ...eventSelect, venues: { select: { id: true, number: true } } } },
} satisfies Prisma.SecretaryInvitationSelect;

function inboxItem(row: Prisma.SecretaryInvitationGetPayload<{ select: typeof inboxSelect }>, applicant = false) {
  const targets = new Set((row.venues as InvitationVenue[]).map(v => v.id));
  // По открытой ссылке до назначения не выдаём названия и ковры закрытых турниров.
  return {
    id: row.id, orgName: row.event.org.name, expiresAt: row.expiresAt.toISOString(), awaitingApproval: row.openLink,
    title: applicant ? '' : row.event.title || 'Турнир без названия',
    venueNumbers: applicant ? [] : row.event.venues.filter(v => targets.has(v.id)).map(v => v.number).sort((a, b) => a - b),
  };
}

function addressed(account: Recipient) {
  if (account.email.toLowerCase().endsWith(LEGACY_ACCOUNT_DOMAIN)) invitationMissing();
  // Пока письмо не отправлено, приглашение нельзя принять через входящие.
  return { OR: [
    { email: account.email, NOT: { tokenHash: { startsWith: DELIVERY_PENDING } } },
    { targetAccountId: account.id },
  ] };
}

function checkVersions(targets: InvitationVenue[], venues: Venue[]) {
  const versions = new Map(venues.map(v => [v.id, v.assignmentVersion]));
  if (!targets.length || targets.length !== venues.length || targets.some(v => versions.get(v.id) !== v.version)) {
    conflict();
  }
}

// У старых ссылок нет issuerKind. Проверяем, сохранил ли их автор хотя бы одно полномочие на этом турнире.
async function checkIssuer(
  tx: Tx, orgId: string, ownerAccountId: string | null,
  row: { actorId: string; issuerKind: string | null; eventId: string },
) {
  const { actorId, issuerKind, eventId } = row;
  if ((!issuerKind || issuerKind === 'organization') && actorId === orgId) return;
  if (!await tx.account.findUnique({ where: { id: actorId, ...current }, select: { id: true } })) invitationMissing();
  if ((!issuerKind || issuerKind === 'owner') && actorId === ownerAccountId) return;
  if ((!issuerKind || issuerKind === 'executor') && await tx.executorEvent.findFirst({
    where: { eventId, event: { orgId }, canAssignSecretaries: true, executor: { orgId, accountId: actorId } },
    select: { eventId: true },
  })) return;
  invitationMissing();
}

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
async function lock(tx: Tx, scope: EventScope & Partial<Actor>, eventId: string, ids?: string[]) {
  const { orgId, executorAccountId } = scope;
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
  if (!event || (scope.byAccount && !executorAccountId && event.org.ownerAccountId !== scope.actorId)) {
    throw new NotFoundException('Турнир недоступен');
  }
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
        select: {
          id: true, email: true, venues: true, expiresAt: true, acceptedById: true,
          targetAccountId: true, openLink: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      const accountIds = rows.map(row => row.acceptedById ?? row.targetAccountId).filter(Boolean);
      const contacts = await tx.account.findMany({
        where: { id: { in: accountIds }, ...personalAccount },
        select: { id: true, publicId: true, displayName: true }, orderBy: { displayName: 'asc' },
      });
      const byId = new Map(contacts.map(contact => [contact.id, contact]));
      const accepted = new Map<string, string | null>();
      for (const { acceptedById, email } of rows) {
        if (acceptedById && !accepted.has(acceptedById)) accepted.set(acceptedById, email);
      }
      const requests = await tx.secretaryAudit.findMany({
        where: { eventId, event: { orgId }, kind: 'replacement_requested' }, select: { details: true, actorId: true },
      });
      const needsReplacement = new Set(requests.map(({ details, actorId }) => {
        const { venueId, assignmentVersion } = details as { venueId: string; assignmentVersion: number };
        return `${venueId}:${actorId}:${assignmentVersion}`;
      }));
      const until = secretaryUntil(event.org);
      return {
        eventId, orgName: event.org.name, title: event.title || 'Турнир без названия', secretaryProfile: event.secretaryProfile,
        secretaryUntil: until?.toISOString() ?? null, ended, locked,
        enabled: !ended && secretaryEnabled(event),
        canActivate: !ended && !locked && !!until && until > new Date(),
        venues: event.venues.map(({ secretaryAccount, ...v }) => ({
          ...v, secretaryName: secretaryAccount?.displayName ?? null,
          replacementRequested: needsReplacement.has(`${v.id}:${v.secretaryAccountId}:${v.assignmentVersion}`),
        })),
        invitations: ended ? [] : rows.filter(row => !row.acceptedById).map(row => {
          const targets = row.venues as InvitationVenue[];
          const target = byId.get(row.targetAccountId);
          return {
            id: row.id, email: row.email, expiresAt: row.expiresAt.toISOString(), venueIds: targets.map(v => v.id),
            applicant: row.openLink && !!target,
            displayName: target?.displayName, publicId: target?.publicId ?? undefined,
            status: targets.every(v => versions.get(v.id) === v.version) ? 'pending' as const : 'conflict' as const,
          };
        }),
        secretaries: contacts.filter(c => accepted.has(c.id)).map(({ id, displayName, publicId }) => ({
          accountId: id, displayName, publicId: publicId ?? undefined, email: accepted.get(id) ?? undefined,
        })),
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
      const until = secretaryUntil(event.org);
      if (profile && (!until || until <= new Date())) {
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

  async invite(
    actor: Organizer, eventId: string, input: SecretaryInvitationInputDto, openLink = false,
  ): Promise<SecretaryInvitationLinkDto | undefined> {
    requireInvitations();
    const { orgId } = actor;
    const email = input.email?.trim().toLowerCase();
    const publicId = normalizeAccountPublicId(input.publicId);
    if (!openLink && (!!email === !!input.publicId || (input.publicId && !publicId) || email?.endsWith(LEGACY_ACCOUNT_DOMAIN))) {
      throw new BadRequestException('Укажите почту или корректный ID аккаунта');
    }
    await this.confirm(actor, eventId, input.password);
    if (email && !this.mail.canSendToRecipient()) throw new ServiceUnavailableException('Отправка писем временно недоступна');
    const token = randomBytes(32).toString('base64url');
    const tokenHash = digest(token);
    const link = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
    link.hash = new URLSearchParams({ [openLink ? 'secretaryApplication' : 'secretaryInvitation']: token }).toString();
    const { id, numbers, title, expiresAt } = await this.prisma.$transaction(async tx => {
      const { event, venues } = await lock(tx, actor, eventId, input.venueIds);
      if (venues.length !== input.venueIds.length) throw new NotFoundException('Ковёр не найден');
      requireModule(event);
      const { assignmentVersions } = input;
      if (assignmentVersions) {
        if (assignmentVersions.length !== input.venueIds.length) throw new BadRequestException('Проверьте версии ковров');
        checkVersions(input.venueIds.map((id, i) => ({ id, version: assignmentVersions[i] })), venues);
      }
      const target = publicId && await tx.account.findUnique({
        where: { publicId, ...publicAccount }, select: { id: true },
      });
      if (publicId && !target) throw new NotFoundException('Профиль недоступен');
      if (email || target) limit(this.deliveries, email ?? target.id);
      const targets = venues.map(v => ({ id: v.id, version: v.assignmentVersion }));
      const previous = { eventId, event: { orgId }, ...pending() };
      // Перевыпуск ссылки на тот же набор ковров закрывает и уже поданную заявку.
      let recipient: Prisma.SecretaryInvitationWhereInput;
      if (openLink) {
        const links = await tx.secretaryInvitation.findMany({
          where: { ...previous, actorId: actor.actorId, openLink: true }, select: { id: true, venues: true },
        });
        const same = links.filter(row => {
          const old = row.venues as InvitationVenue[];
          return old.length === targets.length && old.every(v => input.venueIds.includes(v.id));
        });
        recipient = { id: { in: same.map(row => row.id) } };
      } else {
        recipient = email ? { email } : { openLink: false, targetAccountId: target.id };
      }
      const replaced = await tx.secretaryInvitation.updateManyAndReturn({
        where: { ...previous, ...recipient }, data: { revokedAt: new Date() }, select: { id: true },
      });
      const invitation = await tx.secretaryInvitation.create({
        data: {
          eventId, email, openLink, targetAccountId: target?.id, venues: targets,
          tokenHash: email ? DELIVERY_PENDING + tokenHash : tokenHash,
          actorId: actor.actorId, issuerKind: actor.executorAccountId ? 'executor' : actor.byAccount ? 'owner' : 'organization',
          expiresAt: new Date(Date.now() + INVITATION_TTL),
        },
        select: { id: true, expiresAt: true },
      });
      await audit(tx, eventId, actor, 'invite', {
        invitationId: invitation.id, targets, replaced: replaced.map(r => r.id),
        mode: openLink ? 'link' : email ? 'email' : 'profile',
      });
      return { ...invitation, numbers: venues.map(v => v.number).sort((a, b) => a - b), title: event.title };
    });
    if (openLink) return { link: link.toString(), expiresAt: expiresAt.toISOString() };
    if (!email) return;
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
    await this.prisma.secretaryInvitation.updateMany({
      where: { id, eventId, event: { orgId }, ...pending(), tokenHash: DELIVERY_PENDING + tokenHash },
      data: { tokenHash },
    });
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

  async inbox(account: Recipient) {
    const recipient = await this.prisma.account.findUnique({
      where: { id: account.id, email: account.email, ...current }, select: { displayName: true, publicId: true },
    });
    if (!recipient) invitationMissing();
    const rows = await this.prisma.secretaryInvitation.findMany({
      where: { ...addressed(account), ...pending(), event: activeEvent }, select: inboxSelect, orderBy: { createdAt: 'desc' },
    });
    return { items: rows.filter(row => secretaryEnabled(row.event)).map(row => ({
      ...inboxItem(row, row.openLink), ...recipient,
    })) };
  }

  async requests(orgId: string) {
    if (!orgId) throw new NotFoundException('Организация не найдена');
    const rows = await this.prisma.secretaryInvitation.findMany({
      where: { ...pending(), event: { ...activeEvent, orgId }, openLink: true, targetAccountId: { not: null } },
      select: inboxSelect, orderBy: { createdAt: 'desc' },
    });
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: rows.map(r => r.targetAccountId) }, ...personalAccount },
      select: { id: true, displayName: true, publicId: true },
    });
    const byId = new Map(accounts.map(a => [a.id, a]));
    return { items: rows.flatMap(row => {
      const applicant = byId.get(row.targetAccountId);
      return applicant && secretaryEnabled(row.event) ? [{
        ...inboxItem(row), eventId: row.event.id, displayName: applicant.displayName, publicId: applicant.publicId,
      }] : [];
    }) };
  }

  async preview(account: Recipient, token: string) {
    requireInvitations();
    const row = await this.prisma.secretaryInvitation.findFirst({
      where: { openLink: true, tokenHash: digest(token), targetAccountId: null, ...pending(), event: activeEvent },
      select: { expiresAt: true, event: { select: eventSelect } },
    });
    if (!row || !secretaryEnabled(row.event)) invitationMissing();
    const applicant = await this.prisma.account.findUnique({
      where: { id: account.id, ...current }, select: { displayName: true, publicId: true },
    });
    if (!applicant) invitationMissing();
    if (!applicant.publicId) throw new BadRequestException('ID появится автоматически. Откройте ссылку после переноса аккаунта.');
    return { ...applicant, orgName: row.event.org.name, expiresAt: row.expiresAt.toISOString() };
  }

  async apply(account: Recipient, token: string) {
    requireInvitations();
    limit(this.activations, account.id);
    await this.respond({ openLink: true, tokenHash: digest(token), targetAccountId: null }, { kind: 'apply', account });
  }

  async decline(account: Recipient, id: string) {
    await this.prisma.$transaction(async tx => {
      const row = await tx.secretaryInvitation.findFirst({
        where: { id, ...addressed(account), ...pending(), event: activeEvent },
        select: { eventId: true, event: { select: { orgId: true } } },
      });
      if (!row) invitationMissing();
      const { eventId, event: { orgId } } = row;
      await lock(tx, { orgId }, eventId, []);
      const result = await tx.secretaryInvitation.updateMany({
        where: { id, eventId, event: { orgId }, ...addressed(account), ...pending() }, data: { revokedAt: new Date() },
      });
      if (!result.count) invitationMissing();
      await audit(tx, eventId, { actorId: account.id, byAccount: true }, 'decline', { invitationId: id });
    });
  }

  accept(account: Recipient, input: { token: string } | { id: string }) {
    limit(this.activations, account.id);
    const identity = 'token' in input
      ? { email: account.email, tokenHash: digest(input.token) }
      : { id: input.id, ...addressed(account) };
    return this.respond({ ...identity, openLink: false }, { kind: 'accept', account });
  }

  async approve(actor: Organizer, eventId: string, id: string, password: string) {
    requireInvitations();
    await this.confirm(actor, eventId, password);
    await this.respond({
      id, eventId, event: { orgId: actor.orgId }, openLink: true, targetAccountId: { not: null },
    }, { kind: 'approve', actor });
  }

  private async respond(identity: Prisma.SecretaryInvitationWhereInput, response: InvitationResponse) {
    requireInvitations();
    const approver = response.kind === 'approve' ? response.actor : undefined;
    return this.prisma.$transaction(async tx => {
      const row = await tx.secretaryInvitation.findFirst({
        where: { AND: [identity, { event: activeEvent }], ...pending() },
        select: {
          id: true, eventId: true, event: { select: { orgId: true } }, venues: true, actorId: true,
          issuerKind: true, email: true, targetAccountId: true,
        },
      });
      if (!row) invitationMissing();
      const { eventId, event: { orgId } } = row;
      const targets = row.venues as InvitationVenue[];
      const { event, venues } = await lock(tx, approver ?? { orgId }, eventId, targets.map(v => v.id));
      if (!secretaryEnabled(event)) invitationMissing();
      await checkIssuer(tx, orgId, event.org.ownerAccountId, row);
      const account = await tx.account.findUnique({
        where: {
          id: response.kind === 'approve' ? row.targetAccountId : response.account.id,
          email: row.email ?? undefined, ...current,
        },
        select: { id: true, publicId: true },
      });
      if (!account || (response.kind === 'apply' && !account.publicId)) invitationMissing();
      const result = await tx.secretaryInvitation.updateMany({
        where: { id: row.id, eventId, event: { orgId }, targetAccountId: row.targetAccountId, AND: [identity], ...pending() },
        data: response.kind === 'apply'
          ? { targetAccountId: account.id }
          : { acceptedAt: new Date(), acceptedById: account.id },
      });
      if (!result.count) invitationMissing();
      checkVersions(targets, venues);
      const changes = response.kind === 'apply' ? [] : await assign(tx, orgId, eventId, venues, account.id);
      await audit(tx, eventId, approver ?? { actorId: account.id, byAccount: true }, response.kind, {
        invitationId: row.id, issuerId: row.actorId, accountId: account.id, changes,
      });
      return { eventId };
    });
  }

  async requestReplacement(accountId: string, eventId: string, venueId: string, assignmentVersion: number) {
    await this.prisma.$transaction(async tx => {
      const scope = await tx.event.findUnique({
        where: { id: eventId, ...activeEvent, publishedAt: { not: null }, venues: { some: { id: venueId, secretaryAccountId: accountId } } },
        select: { orgId: true },
      });
      if (!scope) throw new NotFoundException('Ковёр не найден');
      const { event, venues } = await lock(tx, scope, eventId, [venueId]);
      if (venues[0]?.secretaryAccountId !== accountId) throw new NotFoundException('Ковёр не найден');
      requireModule(event);
      if (venues[0].assignmentVersion !== assignmentVersion) conflict();
      const live = await tx.bout.findFirst({
        where: {
          eventId, event: { ...scope, publishedAt: { not: null }, startedAt: { not: null } },
          venueId, venue: { eventId, scoreSource: { notIn: ['uww', 'manual'] } },
          startedAt: { not: null }, endedAt: null,
        },
        select: { id: true },
      });
      if (!live) throw new NotFoundException('Схватка недоступна');
      const previous = await tx.secretaryAudit.findFirst({
        where: {
          eventId, event: scope, kind: 'replacement_requested', actorId: accountId,
          AND: [{ details: { path: ['venueId'], equals: venueId } }, { details: { path: ['assignmentVersion'], equals: assignmentVersion } }],
        },
        select: { id: true },
      });
      if (!previous) await audit(tx, eventId, { actorId: accountId, byAccount: true }, 'replacement_requested', {
        venueId, assignmentVersion,
      });
    });
  }

  async transfer(actor: Organizer, eventId: string, venueId: string, input: SecretaryTransferInputDto) {
    if (input.accountId) requireInvitations();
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
          where: { id: accountId, ...current }, select: { id: true },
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
        select: { id: true },
      });
      if (!accepted) throw new NotFoundException('Секретарь не найден');
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { email: true } });
      const changes = await assign(tx, orgId, eventId, venues.filter(v => v.secretaryAccountId === accountId), null);
      await tx.secretaryInvitation.updateMany({
        where: {
          eventId, event: { orgId }, revokedAt: null,
          OR: [
            { acceptedById: accountId }, { targetAccountId: accountId, acceptedAt: null },
            ...(account ? [{ email: account.email, acceptedAt: null }] : []),
          ],
        },
        data: { revokedAt: new Date() },
      });
      await audit(tx, eventId, actor, 'revoke', { accountId, changes });
    });
  }
}
