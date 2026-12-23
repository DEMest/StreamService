import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { verifiedAccount, type AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaService } from '../prisma/prisma.service';

export class StudioChannelDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() slug: string;
  @ApiProperty() orgName: string;
  @ApiProperty() orgSlug: string;
  @ApiProperty() isPublic: boolean;
  @ApiProperty() isLive: boolean;
  @ApiProperty() recordingEnabled: boolean;
}

@ApiTags('studio')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@Controller('v1/me/streams')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('account')
export class ExecutorStreamController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: [StudioChannelDto] })
  async list(@Req() req: AccountRequest): Promise<StudioChannelDto[]> {
    const accountId = verifiedAccount(req).id;
    const grants = await this.prisma.executorStream.findMany({
      where: { executor: { accountId, org: { isActive: true } } },
      select: {
        executor: { select: { orgId: true, org: { select: { name: true, slug: true } } } },
        stream: { select: {
          orgId: true, id: true, name: true, slug: true, isPublic: true, isLive: true, recordingEnabled: true,
        } },
      },
      orderBy: [{ executor: { org: { name: 'asc' } } }, { stream: { slug: 'asc' } }],
    });
    return grants.flatMap(({ executor, stream: { orgId, ...stream } }) =>
      orgId === executor.orgId ? [{ ...stream, orgName: executor.org.name, orgSlug: executor.org.slug }] : []);
  }
}
