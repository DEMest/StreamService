import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiException } from '../common/api/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { publicEventWhere } from './event-visibility';
import { EventFavoritesDto, FavoriteChangesDto, BoutLikeDto, TournamentSubscriptionDto } from './tournament-engagement.dto';

@Injectable()
export class TournamentEngagementService {
  constructor(private readonly prisma: PrismaService) {}

  setLike(accountId: string, eventId: string, boutId: string, liked: boolean): Promise<BoutLikeDto> {
    return this.prisma.$transaction(async (tx) => {
      const bout = await tx.bout.findFirst({
        where: { id: boutId, eventId, event: publicEventWhere, venue: { eventId } },
        select: { id: true },
      });
      if (!bout) throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Схватка не найдена');

      const key = { accountId, boutId };
      if (liked) await tx.boutLike.createMany({ data: key, skipDuplicates: true });
      else await tx.boutLike.deleteMany({ where: key });
      return { liked, likeCount: await tx.boutLike.count({ where: { boutId } }) };
    });
  }

  async favorites(accountId: string, changes?: FavoriteChangesDto): Promise<EventFavoritesDto> {
    if (changes && accountId !== changes.viewer) {
      throw new ApiException(HttpStatus.CONFLICT, 'ACCOUNT_CHANGED', 'Аккаунт изменился');
    }
    const ids = changes ? await this.prisma.$transaction(async tx => {
      // Сериализуем первое добавление и изменения с нескольких устройств.
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      const previous = await tx.accountEventFavorites.findUnique({ where: { accountId } });
      const next = new Set(previous?.eventIds);
      for (const id of changes.remove) next.delete(id);
      for (const id of changes.add) next.add(id);
      const eventIds = [...next].slice(-200);
      await tx.accountEventFavorites.upsert({
        where: { accountId }, create: { accountId, eventIds }, update: { eventIds },
      });
      return eventIds;
    }) : (await this.prisma.accountEventFavorites.findUnique({ where: { accountId } }))?.eventIds ?? [];
    const rows = await this.prisma.event.findMany({
      where: { ...publicEventWhere, id: { in: ids } }, select: { id: true, title: true },
    });
    const titles = new Map(rows.map(row => [row.id, row.title]));
    return { viewer: accountId, items: ids.map(id => ({ id, title: titles.get(id) ?? null })) };
  }

  setSubscription(accountId: string, eventId: string, subscribed: boolean): Promise<TournamentSubscriptionDto> {
    return this.prisma.$transaction(async (tx) => {
      const event = await tx.event.findFirst({
        where: { ...publicEventWhere, id: eventId },
        select: { id: true },
      });
      if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');

      const key = { accountId, eventId };
      if (subscribed) await tx.tournamentSubscription.createMany({ data: key, skipDuplicates: true });
      else await tx.tournamentSubscription.deleteMany({ where: key });
      return { subscribed };
    });
  }
}
