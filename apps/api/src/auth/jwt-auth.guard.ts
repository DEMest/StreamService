import { CanActivate, ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import type { AccountRequest } from './account-identity';
import { AccountSessionsService } from './account-sessions.service';
import { extractHttpAccessToken } from './access-token';
import { REFRESH_COOKIE } from './auth-response';
import type { JwtPayload } from './auth.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    @Optional() private accountSessions?: AccountSessionsService,
    @Optional() private prisma?: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AccountRequest>();
    const token = extractHttpAccessToken(req);
    if (!token) {
      // Первый визит гостя и истёкший access дают один и тот же 401.
      // Браузер не видит HttpOnly-cookie и без подсказки зря запрашивает refresh.
      if (!req.headers?.authorization && !req.cookies?.[REFRESH_COOKIE]) {
        req.res?.set({ 'X-Session-Refresh': 'skip', 'Cache-Control': 'private, no-store' });
      }
      throw new UnauthorizedException('Not authenticated');
    }
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
      // Refresh-токен не должен пускать на обычные endpoint'ы. type undefined
      // — legacy access (до миграции на пару access/refresh), считаем валидным.
      if (payload.type === 'refresh') {
        throw new UnauthorizedException('Refresh token cannot be used for API calls');
      }
    } catch (e) {
      if (e instanceof UnauthorizedException) throw e;
      throw new UnauthorizedException('Invalid or expired token');
    }
    if (payload.staffSessionId) {
      const session = await this.prisma?.staffSession.findUnique({
        where: { id: payload.staffSessionId, userId: payload.sub, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!session) throw new UnauthorizedException('Сессия кабинета завершена');
    }
    if (payload.accountId || payload.sessionId || payload.role === 'account') {
      if (!this.accountSessions) throw new UnauthorizedException('Сессия аккаунта недоступна');
      req.accountSession = await this.accountSessions.access(payload);
    }
    req.user = payload;
    return true;
  }
}
