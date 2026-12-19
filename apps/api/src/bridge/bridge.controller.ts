import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { EventParamsDto } from '../event/event-feed.dto';
import { StudioEventAccess, StudioOriginGuard } from '../org/studio-event-access';
import {
  BridgeCodeDto, BridgeSavedDto, BridgeStatusDto, MappingDto, PairDto, PairedDto,
  SelectArenaDto, BridgeSessionDto, SyncDto, SyncResponseDto,
} from './bridge.dto';
import { BridgeService } from './bridge.service';

@ApiTags('bridge')
@Controller('v1/bridge')
export class BridgeController {
  constructor(private readonly service: BridgeService) {}

  @Post('pair') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PairedDto })
  pair(@Body() body: PairDto) {
    return this.service.pair(body.code);
  }

  @Post('session') @HttpCode(200) @Header('Cache-Control', 'no-store')
  @ApiBearerAuth() @ApiOkResponse({ type: BridgeSessionDto })
  session(@Headers('authorization') header: string) {
    return this.service.session(header);
  }

  @Post('sync') @HttpCode(200)
  @ApiBearerAuth() @ApiOkResponse({ type: SyncResponseDto })
  sync(@Headers('authorization') header: string, @Body() body: SyncDto) {
    return this.service.sync(header, body);
  }
}

@ApiTags('studio-bridge')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@Controller('v1/org/events/:eventId/bridge')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin', 'account')
export class StudioBridgeController {
  constructor(private readonly service: BridgeService, private readonly access: StudioEventAccess) {}

  @Get() @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: BridgeStatusDto })
  async status(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.service.status(await this.access.resolve(req, eventId), eventId);
  }

  @Post('code') @HttpCode(200) @UseGuards(StudioOriginGuard) @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: BridgeCodeDto })
  async code(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.service.code(await this.access.resolve(req, eventId), eventId);
  }

  @Post('revoke') @HttpCode(200) @UseGuards(StudioOriginGuard)
  @ApiOkResponse({ type: BridgeSavedDto })
  async revoke(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.service.revoke(await this.access.resolve(req, eventId), eventId);
  }

  @Post('select') @HttpCode(200) @UseGuards(StudioOriginGuard)
  @ApiOkResponse({ type: BridgeSavedDto })
  async select(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() body: SelectArenaDto) {
    return this.service.select(await this.access.resolve(req, eventId), eventId, body.arenaEventId);
  }

  @Post('venue') @HttpCode(200) @UseGuards(StudioOriginGuard)
  @ApiOkResponse({ type: BridgeSavedDto })
  async venue(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() body: MappingDto) {
    return this.service.venue(await this.access.resolve(req, eventId), eventId, body);
  }

  @Post('import') @HttpCode(200) @UseGuards(StudioOriginGuard)
  @ApiOkResponse({ type: BridgeSavedDto })
  async importSchedule(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto) {
    return this.service.importSchedule(await this.access.resolve(req, eventId), eventId);
  }
}
