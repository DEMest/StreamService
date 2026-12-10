import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { EVENT_ID_PATTERN, EventParamsDto } from './event-feed.dto';

export class EventBoutParamsDto extends EventParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  boutId: string;
}

export class BoutLikeDto {
  @ApiProperty({ description: 'Поставил ли текущий аккаунт лайк.' })
  liked: boolean;

  @ApiProperty({ type: 'integer', minimum: 0 })
  likeCount: number;
}

export class TournamentSubscriptionDto {
  @ApiProperty({ description: 'Подписан ли текущий аккаунт на турнир.' })
  subscribed: boolean;
}
