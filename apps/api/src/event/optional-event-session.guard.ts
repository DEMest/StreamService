import { applyDecorators, ExecutionContext, Injectable, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiSecurity } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Injectable()
export class OptionalEventSessionGuard extends JwtAuthGuard {
  override async canActivate(ctx: ExecutionContext): Promise<boolean> {
    try {
      return await super.canActivate(ctx);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      return true;
    }
  }
}

export const OptionalEventSession = () => applyDecorators(
  UseGuards(OptionalEventSessionGuard), ApiSecurity({}), ApiBearerAuth(), ApiCookieAuth('accessCookie'),
);
