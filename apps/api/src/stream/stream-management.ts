import {
  applyDecorators, CanActivate, createParamDecorator, ExecutionContext, Header, Injectable, NotFoundException,
  SetMetadata, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import type { JwtPayload } from '../auth/auth.service';
import { Roles } from '../auth/roles.decorator';
import { StudioOriginGuard } from '../org/studio-event-access';
import { PrismaService } from '../prisma/prisma.service';

export type StreamOperator = JwtPayload & { executorAccountId?: string };
type OperatorRequest = AccountRequest & { streamOperator?: StreamOperator };
const resource = Symbol('streamResource');

// Между guard и SQL может пройти время, например пока FileInterceptor принимает
// файл. Проверяем назначение в самом запросе перед чтением ключа или изменением.
export function managedStreamFilter(orgId: string, accountId?: string) {
  if (accountId === undefined) return { orgId };
  return { orgId, executors: { some: { executor: { orgId, accountId, org: { isActive: true } } } } };
}

export function handleMissingStream(error: unknown): never {
  if ((error as { code?: string })?.code === 'P2025') throw new NotFoundException('Трансляция не найдена');
  throw error;
}

// Доступ выдаётся только для помеченных методов с одним каналом или его записью.
// Не подменяем req.user: у личного аккаунта по-прежнему нет доступа к организации.
@Injectable()
class StreamManagementGuard implements CanActivate {
  private readonly origin = new StudioOriginGuard();

  constructor(private readonly prisma: PrismaService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<OperatorRequest>();
    if (req.user?.role === 'org_admin' && req.user.orgId) {
      req.streamOperator = req.user;
      return true;
    }
    if (req.user?.role !== 'account') throw new UnauthorizedException('Сессия недоступна');
    const accountId = verifiedAccount(req).id;
    if (req.method !== 'GET' && req.method !== 'HEAD') this.origin.canActivate(ctx);
    const id = req.params.id ?? req.params.broadcastId;
    if (typeof id !== 'string' || !id) throw new NotFoundException('Трансляция не найдена');
    const archive = this.reflector.get(resource, ctx.getHandler()) === 'broadcast';
    const grant = await this.prisma.executorStream.findFirst({
      where: {
        executor: { accountId, org: { isActive: true } },
        ...(archive ? { stream: { broadcasts: { some: { id } } } } : { streamId: id }),
      },
      select: {
        executor: { select: { orgId: true, org: { select: { slug: true } } } },
        stream: { select: { orgId: true } },
      },
    });
    if (!grant || grant.executor.orgId !== grant.stream.orgId) throw new NotFoundException('Трансляция не найдена');
    req.streamOperator = {
      ...req.user, orgId: grant.executor.orgId, orgSlug: grant.executor.org.slug, executorAccountId: accountId,
    };
    return true;
  }
}

export function ManageStream(target: 'stream' | 'broadcast' = 'stream') {
  return applyDecorators(
    Roles('org_admin', 'account'), SetMetadata(resource, target), UseGuards(StreamManagementGuard),
    Header('Cache-Control', 'private, no-store'),
  );
}

export const StreamOperator = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<OperatorRequest>().streamOperator,
);
