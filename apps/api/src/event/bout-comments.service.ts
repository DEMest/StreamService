import { ScoreboardGateway } from './scoreboard.gateway';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { publicAccount } from '../auth/invitations';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { PrismaService } from '../prisma/prisma.service';
import { BoutCommentDto, BoutCommentPageDto, BoutCommentParamsDto } from './bout-comments.dto';
import { publicRecordingSql } from './bout-feed-filters';
import { EVENT_ID_PATTERN } from './event-feed.dto';
import { publicEventWhereSql } from './event-visibility';
import { EventBoutParamsDto } from './tournament-engagement.dto';

const select = {
  id: true, text: true, createdAt: true, accountId: true,
} satisfies Prisma.BoutCommentSelect;

type Comment = Prisma.BoutCommentGetPayload<{ select: typeof select }>;

async function present(tx: Prisma.TransactionClient, rows: Comment[], viewer?: string): Promise<BoutCommentDto[]> {
  // Видимость может измениться уже после публикации. Учитываем её для всей страницы одним запросом.
  const accounts = rows.length && process.env.ACCOUNT_INVITATIONS_PAUSED !== 'true'
    ? await tx.account.findMany({
      where: { ...publicAccount, id: { in: rows.map(row => row.accountId) } },
      select: { id: true, displayName: true },
    }) : [];
  const names = new Map(accounts.map(account => [account.id, account.displayName]));
  return rows.map(({ id, text, createdAt, accountId }) => ({
    id, text, createdAt, author: names.get(accountId) ?? 'Зритель', mine: viewer === accountId,
  }));
}

type Position = { boutId: string; at: number; id: string };

@Injectable()
export class BoutCommentsService {
  private readonly limiter = new SlidingWindowLimiter(10, 60_000);

  constructor(private readonly prisma: PrismaService, private readonly updates: ScoreboardGateway) {}

  private async checkAccess(tx: Prisma.TransactionClient, { eventId, boutId }: EventBoutParamsDto) {
    // Ковёр могли перепривязать после эфира. Проверяем исходный поток и границы записи, как в ленте.
    const [row] = await tx.$queryRaw<{ chatEnabled: boolean }[]>`
      SELECT o."chatEnabled" FROM "Bout" b
      JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
      JOIN "Event" e ON e.id = b."eventId"
      JOIN "Organization" o ON o.id = e."orgId"
      WHERE b.id = ${boutId} AND e.id = ${eventId} AND ${publicEventWhereSql}
        AND ${publicRecordingSql(Prisma.sql`o.id`)}
    `;
    if (!row) throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Запись схватки недоступна');
    if (!row.chatEnabled) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'COMMENTS_DISABLED', 'Организатор отключил обсуждение');
    }
  }

  list(params: EventBoutParamsDto, { cursor, limit }: CursorQueryDto, viewer?: string): Promise<BoutCommentPageDto> {
    const { boutId } = params;
    const after = cursor === undefined ? undefined : decodeCursor(cursor, (raw): raw is Position => {
      const p = raw as Partial<Position> | null;
      return p?.boutId === boutId && typeof p.id === 'string' && EVENT_ID_PATTERN.test(p.id)
        && typeof p.at === 'number' && Number.isSafeInteger(p.at) && p.at >= 0 && p.at < Date.UTC(10000, 0, 1);
    });
    return this.prisma.$transaction(async tx => {
      await this.checkAccess(tx, params);
      const rows = await tx.boutComment.findMany({
        where: { boutId, ...(after && { OR: [
          { createdAt: { lt: new Date(after.at) } },
          { createdAt: new Date(after.at), id: { lt: after.id } },
        ] }) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, select,
      });
      const page = toCursorPage(rows, limit, row => ({ boutId, at: row.createdAt.getTime(), id: row.id }));
      return { signedIn: !!viewer, items: await present(tx, page.items, viewer), nextCursor: page.nextCursor };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async create(params: EventBoutParamsDto, text: string, accountId: string) {
    const comment = await this.prisma.$transaction(async tx => {
      await this.checkAccess(tx, params);
      if (!this.limiter.tryHit(accountId)) {
        throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_REQUESTS', 'Слишком много комментариев. Попробуйте позже');
      }
      const row = await tx.boutComment.create({ data: { boutId: params.boutId, accountId, text }, select });
      const [item] = await present(tx, [row], accountId);
      return item;
    });
    this.updates.commentsChanged(params.eventId, params.boutId);
    return comment;
  }

  async remove(params: BoutCommentParamsDto, accountId: string) {
    const { eventId, boutId, commentId } = params;
    const { count } = await this.prisma.boutComment.deleteMany({
      where: { id: commentId, accountId, boutId, bout: { eventId } },
    });
    if (!count) throw new ApiException(HttpStatus.NOT_FOUND, 'COMMENT_NOT_FOUND', 'Комментарий не найден');
    this.updates.commentsChanged(eventId, boutId);
  }
}
