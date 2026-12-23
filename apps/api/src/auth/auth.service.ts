import { Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Prisma, User } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { AccountService } from './account.service';
import { AccountSessionsService } from './account-sessions.service';
import type { PanelSessionDto, PanelTicketDto } from './auth.dto';

export interface JwtPayload {
  sub: string;
  role: 'superadmin' | 'org_admin' | 'ad_manager' | 'account';
  accountId?: string;
  sessionId?: string;
  staffSessionId?: string;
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

function staffSessionError(error: { code?: string }): never {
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

  async staffId(userId: string): Promise<string | undefined> {
    const identity = await this.prisma.mainAdminIdentity.findUnique({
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

  private async startStaffSession(user: Pick<User, 'id' | 'role' | 'login'>, app: boolean) {
    if (app) return this.staffTokens(user);
    await this.prisma.staffSession.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    const { id } = await this.prisma.staffSession.create({
      data: { userId: user.id, expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
    });
    return this.staffTokens(user, id);
  }

  // Переход на поддомен и обновление cookie продлевают тот же вход.
  // После выхода ни один из двух доменов не может заново создать эту сессию.
  private async renewStaffSession(where: Prisma.StaffSessionWhereUniqueInput) {
    const session = await this.prisma.staffSession.update({
      where: { ...where, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) },
      select: { id: true, user: { select: { id: true, role: true, login: true } } },
    }).catch(staffSessionError);
    return this.staffTokens(session.user, session.id);
  }

  async login(
    login: string,
    password: string,
    { staffOnly = false, app = false }: { staffOnly?: boolean; app?: boolean } = {},
  ) {
    // Сначала проверяем обе служебные роли.
    const user = await this.prisma.user.findUnique({ where: { login } });
    if (user) {
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) throw new UnauthorizedException('Invalid credentials');
      return this.startStaffSession(user, app);
    }

    // У служебного кабинета своя сессия. Не заменяем её сессией организации
    // и не создаём личную сессию на домене, где она не сможет работать.
    if (staffOnly) throw new UnauthorizedException('Invalid credentials');

    // Try org_admin
    const org = await this.prisma.organization.findUnique({ where: { slug: login } });
    if (!org) {
      if (this.accounts && login.includes('@')) return this.accounts.login(login, password);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!org.isActive) throw new UnauthorizedException('Organization is disabled');
    const valid = await bcrypt.compare(password, org.passwordHash);
    if (!valid) throw new UnauthorizedException('Invalid credentials');
    const base: Omit<JwtPayload, 'type'> = {
      sub: org.id,
      role: 'org_admin',
      orgId: org.id,
      orgSlug: org.slug,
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
    }).catch(staffSessionError);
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

  private async verifyRefresh(rawRefresh: string) {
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
  async refresh(rawRefresh: string, app = false) {
    const payload = await this.verifyRefresh(rawRefresh);
    if (payload.role === 'account' && this.accountSessions) return this.accountSessions.refresh(payload);
    // Обе роли из таблицы User обслуживаются одной веткой: роль всё равно
    // перечитывается из БД, поэтому разделять их незачем.
    if (payload.role === 'superadmin' || payload.role === AD_MANAGER_ROLE) {
      if (payload.staffSessionId) {
        return this.renewStaffSession({ id: payload.staffSessionId, userId: payload.sub });
      }
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user) throw new UnauthorizedException('User not found');
      return this.startStaffSession(user, app);
    }
    if (payload.role === 'org_admin') {
      const org = await this.prisma.organization.findUnique({
        where: { id: payload.orgId ?? '' },
      });
      if (!org) throw new UnauthorizedException('Org not found');
      if (!org.isActive) throw new UnauthorizedException('Organization is disabled');
      const base: Omit<JwtPayload, 'type'> = {
        sub: org.id,
        role: 'org_admin',
        orgId: org.id,
        orgSlug: org.slug,
      };
      return {
        accessToken: await this.signAccess(base),
        refreshToken: await this.signRefresh(base),
        role: 'org_admin' as const,
        orgId: org.id,
        orgSlug: org.slug,
        login: org.slug,
      };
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
    } else {
      await this.accountSessions?.revoke(payload);
    }
  }
}
