import { ApiProperty } from '@nestjs/swagger';
import { CATALOG_EVENT_ID } from '../catalog/catalog-source';
import { ArrayMaxSize, IsArray, Matches } from 'class-validator';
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

export class FavoriteChangesDto {
  @ApiProperty({ description: 'Защита от записи изменений после смены аккаунта.' })
  @Matches(EVENT_ID_PATTERN)
  viewer: string;

  @ApiProperty({ type: [String], maxItems: 200 })
  @IsArray() @ArrayMaxSize(200) @Matches(CATALOG_EVENT_ID, { each: true })
  add: string[];

  @ApiProperty({ type: [String], maxItems: 200 })
  @IsArray() @ArrayMaxSize(200) @Matches(CATALOG_EVENT_ID, { each: true })
  remove: string[];
}

export class FavoriteEventDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  title: string | null;
}

export class EventFavoritesDto {
  @ApiProperty()
  viewer: string;

  @ApiProperty({ type: [FavoriteEventDto], description: 'Сначала старые закладки.' })
  items: FavoriteEventDto[];
}
