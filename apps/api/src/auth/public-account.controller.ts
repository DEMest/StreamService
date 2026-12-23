import {
  Body, ConflictException, Controller, Get, Header, HttpCode, HttpException, NotFoundException,
  Param, Post, Put, Req, StreamableFile, UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNoContentResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiProperty, ApiPropertyOptional, ApiResponse, ApiTags,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsBoolean, Length, Matches, ValidateIf } from 'class-validator';
import { Prisma } from '@prisma/client';
import { ApiErrorDto } from '../common/api/api-error';
import { SlidingWindowLimiter } from '../feedback/rate-limiter';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { AccountRequest, verifiedAccount } from './account-identity';
import { normalizeAccountPublicId } from './account-public-id';
import { connectionIp } from './geo-country';
import { personalAccount, publicAccount, requireInvitations } from './invitations';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

class ProfileIdDto {
  @ApiProperty({ pattern: '^[0-9]{15}$' })
  @Matches(/^[0-9]{15}$/)
  publicId: string;
}

class ProfileVisibilityDto extends ProfileIdDto {
  @ApiProperty() @IsBoolean() visible: boolean;
  @ApiPropertyOptional({ description: 'При публикации владелец подтверждает своё совершеннолетие.' })
  @ValidateIf(input => input.visible)
  @Equals(true)
  adult?: boolean;
}

class KnownRecipientDto {
  @ApiProperty({ minLength: 2, maxLength: 80 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @Length(2, 80)
  name: string;

  @ApiPropertyOptional({ pattern: EVENT_ID_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(EVENT_ID_PATTERN)
  eventId?: string;
}

export class PublicAccountDto {
  @ApiProperty() publicId: string;
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) avatarUrl: string | null;
}

const card = { publicId: true, displayName: true, avatarPath: true } as const;

function publicCard({ publicId, displayName, avatarPath }: Prisma.AccountGetPayload<{ select: typeof card }>): PublicAccountDto {
  return { publicId, displayName, avatarUrl: avatarPath ? '/api/v1/public/profiles/' + publicId + '/avatar' : null };
}

@ApiTags('profile')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiResponse({ status: 429, type: ApiErrorDto })
@ApiResponse({ status: 503, type: ApiErrorDto })
@Controller('v1')
export class PublicAccountController {
  private readonly reads = new SlidingWindowLimiter(60, 60_000);

  constructor(private readonly prisma: PrismaService, private readonly images: ImageService) {}

  private limit(key: string) {
    if (!this.reads.tryHit(key)) throw new HttpException('Слишком много запросов. Повторите через минуту.', 429);
  }

  private async lookup(req: AccountRequest, publicId: string) {
    requireInvitations();
    this.limit('ip:' + (connectionIp(req) ?? 'unknown'));
    const row = normalizeAccountPublicId(publicId) && await this.prisma.account.findUnique({
      where: { publicId, ...publicAccount }, select: card,
    });
    if (!row) throw new NotFoundException('Профиль недоступен');
    return row;
  }

  @Get('public/profiles/:publicId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiOkResponse({ type: PublicAccountDto })
  async profile(@Req() req: AccountRequest, @Param() { publicId }: ProfileIdDto) {
    return publicCard(await this.lookup(req, publicId));
  }

  @Get('public/profiles/:publicId/avatar')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiOkResponse({ content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } })
  async avatar(@Req() req: AccountRequest, @Param() { publicId }: ProfileIdDto) {
    const { avatarPath } = await this.lookup(req, publicId);
    const data = avatarPath && await this.images.serve(avatarPath);
    if (!data) throw new NotFoundException('Фото недоступно');
    return new StreamableFile(data, { type: 'image/jpeg' });
  }

  @Put('me/visibility')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('account', 'org_admin')
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @HttpCode(204)
  @ApiResponse({ status: 409, type: ApiErrorDto })
  @ApiNoContentResponse()
  async visibility(@Req() req: AccountRequest, @Body() input: ProfileVisibilityDto) {
    if (input.visible) requireInvitations();
    const { id } = verifiedAccount(req);
    const result = await this.prisma.account.updateMany({
      where: { id, publicId: input.publicId, ...personalAccount },
      data: { publicProfile: input.visible },
    });
    if (!result.count) throw new ConflictException('Обновите профиль и повторите попытку');
  }

  @Post('org/invitation-recipients')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('org_admin', 'account')
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @HttpCode(200)
  @ApiOkResponse({ type: [PublicAccountDto] })
  async known(@Req() req: AccountRequest, @Body() input: KnownRecipientDto) {
    requireInvitations();
    const { eventId, name } = input;
    this.limit('user:' + req.user.sub);
    const delegated = req.user.role === 'account';
    const orgId = req.user.orgId;
    if ((delegated && !eventId) || (!delegated && !orgId)) throw new NotFoundException();
    const event = {
      id: eventId, orgId: delegated ? undefined : orgId, org: { isActive: true },
      ...(delegated && { executors: { some: {
        executor: { accountId: verifiedAccount(req).id }, canAssignSecretaries: true,
      } } }),
    };
    if (eventId && !await this.prisma.event.findFirst({ where: event, select: { id: true } })) {
      throw new NotFoundException('Турнир не найден');
    }
    const studio = { orgId, org: { isActive: true } };
    // Выборку ограничиваем связями организации до поиска. Сравнение кириллицы
    // в JS одинаково на серверах с локалями C и ru_RU, включая символы % и _.
    const term = name.toLowerCase();
    const rows = await this.prisma.account.findMany({
      where: {
        ...publicAccount, publicId: { not: null },
        OR: [
          { secretaryVenues: { some: { event } } },
          ...(!delegated ? [{ studioAccess: { some: studio } }] : []),
        ],
      },
      select: {
        ...card,
        studioAccess: !delegated && { where: studio, select: { nickname: true } },
      },
      orderBy: [{ displayName: 'asc' }, { publicId: 'asc' }],
    });
    return rows.filter(item => item.displayName.toLowerCase().includes(term) ||
      item.studioAccess?.some(row => row.nickname.toLowerCase().includes(term))).slice(0, 10).map(publicCard);
  }
}
