import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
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
