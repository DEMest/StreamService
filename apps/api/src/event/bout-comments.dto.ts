import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import { CursorPage } from '../common/api/cursor';
import { EVENT_ID_PATTERN } from './event-feed.dto';
import { EventBoutParamsDto } from './tournament-engagement.dto';

export class BoutCommentParamsDto extends EventBoutParamsDto {
  @ApiProperty({ pattern: EVENT_ID_PATTERN.source })
  @Matches(EVENT_ID_PATTERN)
  commentId: string;
}

export class CreateBoutCommentDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(1, 500)
  @Matches(/^[^\0]+$/)
  text: string;
}

export class BoutCommentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  text: string;

  @ApiProperty({ description: 'Имя из открытого профиля или «Зритель».' })
  author: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ description: 'Автор комментария — текущий зритель.' })
  mine: boolean;
}

export class BoutCommentPageDto extends CursorPage(BoutCommentDto) {
  @ApiProperty({ description: 'У зрителя есть личный аккаунт в текущем сеансе.' })
  signedIn: boolean;
}
