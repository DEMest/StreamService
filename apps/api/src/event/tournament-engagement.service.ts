import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiException } from '../common/api/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { publicEventWhere } from './event-visibility';
import { BoutLikeDto, TournamentSubscriptionDto } from './tournament-engagement.dto';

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
