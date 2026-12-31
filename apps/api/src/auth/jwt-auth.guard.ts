import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SessionAccessService } from './session-access.service';
import type { AccountRequest } from './account-identity';
import { extractHttpAccessToken } from './access-token';
import { REFRESH_COOKIE } from './auth-response';
import type { JwtPayload } from './auth.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private readonly sessions: SessionAccessService,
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
    req.accountSession = await this.sessions.check(payload, req);
    req.user = payload;
    return true;
  }
}
