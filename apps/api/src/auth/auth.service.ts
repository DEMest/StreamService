import { Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Account, Organization, Prisma, User } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { ApiException } from '../common/api/api-error';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { assertLegacySessionAllowed, assertVerification, ended, lockSessionOwner, SessionInfo } from './session-info';
import { AccountService } from './account.service';
import { AccountSessionsService } from './account-sessions.service';
import type { PanelSessionDto, PanelTicketDto } from './auth.dto';

export type Principal =
  | { kind: 'account'; record: Account }
  | { kind: 'staff'; record: User }
  | { kind: 'org'; record: Organization };

export function requiresCode(principal: Principal) {
  return principal.kind !== 'org' && principal.record.emailLoginRequired;
}

export interface JwtPayload {
  sub: string;
  role: 'superadmin' | 'org_admin' | 'ad_manager' | 'account';
  accountId?: string;
  sessionId?: string;
  staffSessionId?: string;
  orgSessionId?: string;
  jti?: string;
  orgId?: string;
  orgSlug?: string;
  /** Тип токена. Если undefined — legacy access (старые куки до миграции). */
  type?: 'access' | 'refresh';
}

/**
 * Роль рекламного менеджера. Константа, а не литерал по месту: строка живёт
 * ещё и в запросе к БД (`where: { role }`), где union-тип `JwtPayload` уже не
 * подстрахует от опечатки.
 */
export const AD_MANAGER_ROLE = 'ad_manager';

/**
 * Роль владельца записи в таблице `User`. Пока в ней жил один суперадмин, роль
 * выдавалась литералом прямо в login() — с появлением рекламного менеджера так
 * нельзя: он получил бы полный доступ к админке.
 *
 * Неизвестное значение трактуем как `superadmin`: это дефолт схемы, с которым
 * созданы все строки до миграции, и терять на нём вход было бы хуже, чем
 * сохранить существующее поведение.
 */
function userRole(role: string): 'superadmin' | 'ad_manager' {
  return role === AD_MANAGER_ROLE ? AD_MANAGER_ROLE : 'superadmin';
}

const ACCESS_TTL = '1h';
const REFRESH_TTL = 90 * 24 * 60 * 60;
const PANEL_TICKET_TTL_MS = 60_000;

function ticketHash(ticket: string) {
  return createHash('sha256').update(ticket).digest('hex');
}

function sessionError(error: { code?: string }): never {
  if (error.code === 'P2025') throw new UnauthorizedException('Войдите заново');
  throw error;
}

function panelOrigin(role: PanelSessionDto['role']): string {
  const raw = process.env.SITE_URL?.trim() ?? '';
  const site = URL.canParse(raw) ? new URL(raw) : null;
  const panel = role === AD_MANAGER_ROLE ? 'ads' : 'admin';
  const origin = site && `https://${panel}.${site.host}`;
  if (!site || site.protocol !== 'https:' || site.username || site.password || !URL.canParse(origin)) {
    throw new ServiceUnavailableException('Адрес кабинета не настроен');
  }
  return origin;
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    @Optional() private accounts?: AccountService,
    @Optional() private accountSessions?: AccountSessionsService,
  ) {}

  async staffId(userId: string, db: Prisma.TransactionClient = this.prisma): Promise<string | undefined> {
    const identity = await db.mainAdminIdentity.findUnique({
      where: { userId, user: { role: 'superadmin' } }, select: { staffId: true },
    });
    return identity?.staffId;
  }

  private async signAccess(base: Omit<JwtPayload, 'type'>): Promise<string> {
    return this.jwt.signAsync({ ...base, type: 'access' }, { expiresIn: ACCESS_TTL });
  }

  private async signRefresh(base: Omit<JwtPayload, 'type'>): Promise<string> {
    return this.jwt.signAsync({ ...base, type: 'refresh' }, { expiresIn: REFRESH_TTL });
  }

  private async staffTokens(user: Pick<User, 'id' | 'role' | 'login'>, staffSessionId?: string) {
    const role = userRole(user.role);
    const base = { sub: user.id, role, staffSessionId };
    return {
      accessToken: await this.signAccess(base),
      refreshToken: await this.signRefresh(base),
      role,
      login: user.login,
    };
  }

  private async startStaffSession(user: User, info: SessionInfo, db: Prisma.TransactionClient) {
    assertVerification(user.emailLoginRequired, info.verifiedUntil);
    await db.staffSession.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
    const { id } = await db.staffSession.create({
      data: {
        ...info, expiresAt: new Date(Date.now() + REFRESH_TTL * 1000),
        user: { connect: {
          id: user.id, role: user.role, passwordHash: user.passwordHash,
          activationPending: false, emailLoginRequired: user.emailLoginRequired,
        } },
      },
    }).catch(sessionError);
    return this.staffTokens(user, id);
  }

  // Переход на поддомен и обновление cookie продлевают тот же вход.
  // После выхода ни один из двух доменов не может заново создать эту сессию.
  private async renewStaffSession(where: Prisma.StaffSessionWhereUniqueInput) {
    const session = await this.prisma.staffSession.update({
      where: { ...where, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
      select: {
        id: true, verifiedUntil: true,
        user: { select: { id: true, role: true, login: true, emailLoginRequired: true } },
      },
    }).catch(sessionError);
    assertVerification(session.user.emailLoginRequired, session.verifiedUntil);
    return this.staffTokens(session.user, session.id);
  }

  async login(
    login: string,
    password: string,
    { staffOnly = false, app = false, label }: { staffOnly?: boolean; app?: boolean; label?: string } = {},
  ) {
    const principal = await this.checkCredentials(login, password, staffOnly);
    if (requiresCode(principal)) {
      throw new ApiException(403, 'EMAIL_CODE_REQUIRED', 'Обновите приложение или войдите на сайте с кодом из письма');
    }
    return this.open(principal, { clientLabel: label ?? (app ? 'Приложение' : 'Браузер') });
  }

  async checkCredentials(login: string, password: string, staffOnly = false): Promise<Principal> {
    // Сначала проверяем обе служебные роли.
    const user = await this.prisma.user.findUnique({ where: { login } });
    if (user) {
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid || user.activationPending) throw new UnauthorizedException('Invalid credentials');
      return { kind: 'staff', record: user };
    }

    // У служебного кабинета своя сессия. Не заменяем её сессией организации
    // и не создаём личную сессию на домене, где она не сможет работать.
    if (staffOnly) throw new UnauthorizedException('Invalid credentials');

    // Try org_admin
    const org = await this.prisma.organization.findUnique({ where: { slug: login } });
    if (!org) {
      if (this.accounts && login.includes('@')) {
        return { kind: 'account', record: await this.accounts.checkPassword(login, password) };
      }
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!org.isActive || org.legacyLoginEnabled === false) throw new UnauthorizedException('Invalid credentials');
    const valid = await bcrypt.compare(password, org.passwordHash);
    if (!valid) throw new UnauthorizedException('Invalid credentials');
    return { kind: 'org', record: org };
  }

  async open(principal: Principal, info: SessionInfo, db: Prisma.TransactionClient = this.prisma) {
    if (principal.kind === 'account') {
      return this.accountSessions!.open(principal.record.id, principal.record.credentialVersion, info, db);
    }
    if (principal.kind === 'staff') return this.startStaffSession(principal.record, info, db);
    const org = principal.record;
    const session = await db.orgSession.create({
      data: {
        org: { connect: { id: org.id, passwordHash: org.passwordHash, legacyLoginEnabled: true, isActive: true } },
        clientLabel: info.clientLabel ?? 'Браузер', expiresAt: new Date(Date.now() + REFRESH_TTL * 1000),
      },
    }).catch(sessionError);
    return this.orgTokens(org, session.id);
  }

  private async orgTokens(org: Organization, orgSessionId: string) {
    const base: Omit<JwtPayload, 'type'> = {
      sub: org.id,
      role: 'org_admin',
      orgId: org.id,
      orgSlug: org.slug,
      orgSessionId,
    };
    const accessToken = await this.signAccess(base);
    const refreshToken = await this.signRefresh(base);
    return {
      accessToken,
      refreshToken,
      role: 'org_admin' as const,
      orgId: org.id,
      orgSlug: org.slug,
      login: org.slug,
    };
  }

  async issuePanelTicket({ sub, role, staffSessionId }: JwtPayload, rawRefresh?: string): Promise<PanelTicketDto> {
    // Одного access-токена на час недостаточно для выдачи новой сессии на 90 дней.
    // У старых cookie нет идентификатора. На 401 сайт обновит пару и повторит запрос.
    const refresh = await this.verifyRefresh(rawRefresh ?? '');
    if (!staffSessionId || refresh.staffSessionId !== staffSessionId || refresh.sub !== sub ||
        refresh.role !== role || (role !== 'superadmin' && role !== AD_MANAGER_ROLE)) {
      throw new UnauthorizedException('Войдите заново');
    }
    const origin = panelOrigin(role);
    const ticket = randomBytes(32).toString('base64url');
    const now = new Date();
    await this.prisma.panelTicket.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.panelTicket.create({
      data: {
        tokenHash: ticketHash(ticket), role, expiresAt: new Date(now.getTime() + PANEL_TICKET_TTL_MS),
        session: { connect: { id: staffSessionId, userId: sub, user: { role } } },
      },
    }).catch(sessionError);
    return { ticket, origin };
  }

  async openPanelSession({ ticket, role }: PanelSessionDto) {
    // Одно удаление с проверкой срока и роли. При гонке только одна реплика получит sessionId.
    const { sessionId } = await this.prisma.panelTicket.delete({
      where: { tokenHash: ticketHash(ticket), role, expiresAt: { gt: new Date() } },
      select: { sessionId: true },
    }).catch(e => {
      if (e.code === 'P2025') throw new UnauthorizedException('Повторите переход из профиля');
      throw e;
    });
    return this.renewStaffSession({ id: sessionId, user: { role } });
  }

  async verifyRefresh(rawRefresh: string) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(rawRefresh);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Not a refresh token');
    }
    return payload;
  }

  /**
   * Принимает refresh-токен из cookie, валидирует и подписывает новую пару
   * (rotation: одновременно новый refresh, чтобы сессия скользила).
   * Идентификатор юзера/орги перечитывается из БД — права/слаг могли измениться.
   */
  async refresh(rawRefresh: string, app = false, requestId?: string) {
    const payload = await this.verifyRefresh(rawRefresh);
    if (payload.role === 'account' && this.accountSessions) return this.accountSessions.refresh(payload, app ? requestId : undefined);
    // Обе роли из таблицы User обслуживаются одной веткой: роль всё равно
    // перечитывается из БД, поэтому разделять их незачем.
    if (payload.role === 'superadmin' || payload.role === AD_MANAGER_ROLE) {
      if (payload.staffSessionId) {
        return this.renewStaffSession({ id: payload.staffSessionId, userId: payload.sub, user: { role: payload.role } });
      }
      return this.prisma.$transaction(async tx => {
        const subject = 'staff:' + payload.sub;
        await lockSessionOwner(tx, subject);
        await assertLegacySessionAllowed(tx, subject);
        const user = await tx.user.findUnique({ where: { id: payload.sub } });
        if (!user || user.emailLoginRequired || user.role !== payload.role) ended();
        return this.startStaffSession(user, { clientLabel: app ? 'Приложение' : 'Браузер' }, tx);
      });
    }
    if (payload.role === 'org_admin') {
      const org = await this.prisma.organization.findUnique({
        where: { id: payload.orgId ?? '' },
      });
      if (!org || !org.isActive || !org.legacyLoginEnabled || payload.sub !== org.id) ended();
      if (!payload.orgSessionId) {
        return this.prisma.$transaction(async tx => {
          const subject = 'org:' + payload.sub;
          await lockSessionOwner(tx, subject);
          await assertLegacySessionAllowed(tx, subject);
          return this.open({ kind: 'org', record: org }, { clientLabel: app ? 'Приложение' : 'Браузер' }, tx);
        });
      }
      const updated = await this.prisma.orgSession.updateMany({
        where: { id: payload.orgSessionId, orgId: org.id, expiresAt: { gt: new Date() } },
        data: { expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
      });
      if (!updated.count) ended();
      return this.orgTokens(org, payload.orgSessionId);
    }
    throw new UnauthorizedException('Unknown role');
  }

  async revoke(rawRefresh: string): Promise<void> {
    let payload: JwtPayload;
    try {
      payload = await this.verifyRefresh(rawRefresh);
    } catch {
      return;
    }
    if (payload.staffSessionId) {
      await this.prisma.staffSession.deleteMany({ where: { id: payload.staffSessionId, userId: payload.sub } });
    } else if (payload.orgSessionId) {
      await this.prisma.orgSession.deleteMany({ where: { id: payload.orgSessionId, orgId: payload.sub } });
    } else {
      await this.accountSessions?.revoke(payload);
    }
  }
}
