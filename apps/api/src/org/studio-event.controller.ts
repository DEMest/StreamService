import {
  BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req,
  StreamableFile, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCookieAuth,
  ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse,
  ApiServiceUnavailableResponse, ApiTags, ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AccountRequest } from '../auth/account-identity';
import { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { MultiviewLayoutDto } from '../common/viewer-layout.dto';
import { EventBoutParamsDto, EventParamsDto, EventVenueParamsDto } from '../event/event-feed.dto';
import { EventPartnerDto } from '../event/event-partner.dto';
import {
  StudioArticleDto, StudioAthleteInputDto, StudioAthleteParamsDto, StudioBoutInputDto, StudioTournamentDto, StudioEventInputDto,
  StudioEventPageDto, StudioEventsQueryDto, StudioEventQueryDto, StudioVenueStreamDto, StudioImageInputDto, StudioImportedDto, StudioImportDto, StudioPartnerInputDto,
  StudioAssistantInputDto, StudioAssistantStatusDto, StudioSavedDto, StudioVenueInputDto,
} from './studio-event.dto';
import { StudioEventAccess } from './studio-event-access';
import { studioArticles } from './studio-knowledge';
import { StudioEventService } from './studio-event.service';

const jpeg = { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } };
const imageUpload = FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } });

function organization(user: JwtPayload): string {
  if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
  return user.orgId;
}

function imageFile(file: Express.Multer.File | undefined): Express.Multer.File {
  if (!file?.size) throw new BadRequestException('Выберите файл изображения');
  return file;
}

@ApiTags('studio-events')
@ApiBearerAuth()
@ApiCookieAuth('accessCookie')
@ApiBadRequestResponse({ type: ApiErrorDto })
@ApiNotFoundResponse({ type: ApiErrorDto })
@ApiConflictResponse({ type: ApiErrorDto })
@Controller('v1/org/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class StudioEventController {
  constructor(private readonly studio: StudioEventService, private readonly access: StudioEventAccess) {}

  @Get()
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioEventPageDto })
  async list(@Req() req: AccountRequest, @Query() query: StudioEventsQueryDto): Promise<StudioEventPageDto> {
    const page = await this.studio.list(this.access.scope(req), query);
    if (page.delegated && !query.cursor) {
      page.organizations = req.accountSession.account.studioAccess.filter(row => row._count.events).map(row => row.org);
    }
    if (page.delegated && req.accountSession.account.studioAccess.some(row => row._count.streams)) {
      page.hasDelegatedStreams = true;
    }
    return page;
  }

  @Post()
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiCreatedResponse({ type: StudioSavedDto })
  create(@CurrentUser() user: JwtPayload, @Body() input: StudioEventInputDto): Promise<StudioSavedDto> {
    return this.studio.create(organization(user), input);
  }

  @Post('drafts')
  @ApiCreatedResponse({ type: StudioSavedDto })
  draft(@CurrentUser() user: JwtPayload): Promise<StudioSavedDto> {
    return this.studio.createDraft(organization(user));
  }

  @Get('assistant/status')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioAssistantStatusDto })
  assistantStatus(@CurrentUser() user: JwtPayload): Promise<StudioAssistantStatusDto> {
    return this.studio.assistantStatus(organization(user));
  }

  @Post('assistant')
  @HttpCode(200)
  @ApiOkResponse({ type: StudioSavedDto })
  @ApiForbiddenResponse({ type: ApiErrorDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  assist(@CurrentUser() user: JwtPayload, @Body() input: StudioAssistantInputDto): Promise<StudioSavedDto> {
    return this.studio.assist(organization(user), input);
  }

  @Get('assistant/help')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: [StudioArticleDto] })
  @ApiServiceUnavailableResponse({ type: ApiErrorDto })
  async help(@CurrentUser() user: JwtPayload): Promise<StudioArticleDto[]> {
    await this.studio.assistantStatus(organization(user));
    return studioArticles();
  }

  @Get(':eventId')
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioTournamentDto })
  async get(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StudioTournamentDto> {
    return this.studio.get(await this.access.resolve(req, eventId), eventId);
  }

  @Patch(':eventId')
  @Roles('org_admin', 'account')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  async update(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: StudioEventInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.update(await this.access.resolve(req, eventId), eventId, input);
  }

  @Post(':eventId/publish')
  @Roles('org_admin', 'account')
  @HttpCode(200)
  @ApiOkResponse({ type: StudioSavedDto })
  async publish(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StudioSavedDto> {
    return this.studio.publish(await this.access.resolve(req, eventId), eventId);
  }

  @Delete(':eventId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteEvent(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<void> {
    return this.studio.deleteEvent(organization(user), eventId);
  }

  @Put(':eventId/multiview-layout')
  @Roles('org_admin', 'account')
  @HttpCode(204)
  @ApiNoContentResponse()
  async saveLayout(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: MultiviewLayoutDto,
  ) {
    return this.studio.saveLayout(await this.access.resolve(req, eventId), eventId, input);
  }

  @Get(':eventId/streams')
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: [StudioVenueStreamDto] })
  async streams(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StudioVenueStreamDto[]> {
    return this.studio.venueStreams(await this.access.resolve(req, eventId), eventId);
  }

  @Post(':eventId/venues')
  @Roles('org_admin', 'account')
  @ApiCreatedResponse({ type: StudioSavedDto })
  async createVenue(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: StudioVenueInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveVenue(await this.access.resolve(req, eventId), eventId, input);
  }

  @Patch(':eventId/venues/:venueId')
  @Roles('org_admin', 'account')
  @ApiOkResponse({ type: StudioSavedDto })
  async updateVenue(
    @Req() req: AccountRequest, @Param() { eventId, venueId }: EventVenueParamsDto, @Body() input: StudioVenueInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveVenue(await this.access.resolve(req, eventId), eventId, input, venueId);
  }

  @Delete(':eventId/venues/:venueId')
  @Roles('org_admin', 'account')
  @HttpCode(204)
  @ApiNoContentResponse()
  async deleteVenue(@Req() req: AccountRequest, @Param() { eventId, venueId }: EventVenueParamsDto): Promise<void> {
    return this.studio.deleteVenue(await this.access.resolve(req, eventId), eventId, venueId);
  }

  @Post(':eventId/bouts')
  @Roles('org_admin', 'account')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiCreatedResponse({ type: StudioSavedDto })
  async createBout(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: StudioBoutInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveBout(await this.access.resolve(req, eventId), eventId, input);
  }

  @Patch(':eventId/bouts/:boutId')
  @Roles('org_admin', 'account')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  async updateBout(
    @Req() req: AccountRequest, @Param() { eventId, boutId }: EventBoutParamsDto, @Body() input: StudioBoutInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveBout(await this.access.resolve(req, eventId), eventId, input, boutId);
  }

  @Delete(':eventId/bouts/:boutId')
  @Roles('org_admin', 'account')
  @HttpCode(204)
  @ApiNoContentResponse()
  async deleteBout(
    @Req() req: AccountRequest, @Param() { eventId, boutId }: EventBoutParamsDto,
  ): Promise<void> {
    return this.studio.deleteBout(await this.access.resolve(req, eventId), eventId, boutId);
  }

  @Post(':eventId/bouts/import')
  @Roles('org_admin', 'account')
  @HttpCode(200)
  @ApiOkResponse({ type: StudioImportedDto })
  async importBouts(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @Body() input: StudioImportDto,
  ): Promise<StudioImportedDto> {
    return this.studio.importBouts(await this.access.resolve(req, eventId), eventId, input);
  }

  @Patch('athletes/:athleteId')
  @Roles('org_admin', 'account')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  async updateAthlete(
    @Req() req: AccountRequest, @Param() { athleteId }: StudioAthleteParamsDto,
    @Query() { eventId }: StudioEventQueryDto, @Body() input: StudioAthleteInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.updateAthlete(await this.access.forParticipant(req, eventId), athleteId, input);
  }

  @Delete('athletes/:athleteId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteAthlete(@CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto): Promise<void> {
    return this.studio.deleteAthlete(organization(user), athleteId);
  }

  @Get(':eventId/poster')
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPoster(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPoster(await this.access.resolve(req, eventId), eventId), { type: 'image/jpeg' });
  }

  @Post(':eventId/poster')
  @Roles('org_admin', 'account')
  @HttpCode(200)
  @UseInterceptors(imageUpload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioImageInputDto })
  @ApiOkResponse({ type: StudioSavedDto })
  async uploadPoster(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<StudioSavedDto> {
    return this.studio.changePoster(await this.access.resolve(req, eventId), eventId, imageFile(file));
  }

  @Delete(':eventId/poster')
  @Roles('org_admin', 'account')
  @ApiOkResponse({ type: StudioSavedDto })
  async removePoster(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StudioSavedDto> {
    return this.studio.changePoster(await this.access.resolve(req, eventId), eventId);
  }

  @Put(':eventId/partner')
  @Roles('org_admin', 'account')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 2 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioPartnerInputDto })
  @ApiOkResponse({ type: EventPartnerDto })
  async savePartner(
    @Req() req: AccountRequest, @Param() { eventId }: EventParamsDto,
    @Body() input: StudioPartnerInputDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<EventPartnerDto> {
    return this.studio.savePartner(await this.access.resolve(req, eventId), eventId, input, file && imageFile(file));
  }

  @Delete(':eventId/partner')
  @Roles('org_admin', 'account')
  @HttpCode(204)
  @ApiNoContentResponse()
  async deletePartner(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<void> {
    return this.studio.deletePartner(await this.access.resolve(req, eventId), eventId);
  }

  @Get(':eventId/partner/logo')
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPartnerLogo(@Req() req: AccountRequest, @Param() { eventId }: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPartnerLogo(await this.access.resolve(req, eventId), eventId), { type: 'image/jpeg' });
  }

  @Get('athletes/:athleteId/photo')
  @Roles('org_admin', 'account')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPhoto(@Req() req: AccountRequest, @Param() { athleteId }: StudioAthleteParamsDto,
    @Query() { eventId }: StudioEventQueryDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPhoto(await this.access.forParticipant(req, eventId), athleteId), { type: 'image/jpeg' });
  }

  @Post('athletes/:athleteId/photo')
  @Roles('org_admin', 'account')
  @HttpCode(200)
  @UseInterceptors(imageUpload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioImageInputDto })
  @ApiOkResponse({ type: StudioSavedDto })
  async uploadPhoto(
    @Req() req: AccountRequest, @Param() { athleteId }: StudioAthleteParamsDto,
    @Query() { eventId }: StudioEventQueryDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<StudioSavedDto> {
    return this.studio.changePhoto(await this.access.forParticipant(req, eventId), athleteId, imageFile(file));
  }

  @Delete('athletes/:athleteId/photo')
  @Roles('org_admin', 'account')
  @ApiOkResponse({ type: StudioSavedDto })
  async removePhoto(@Req() req: AccountRequest, @Param() { athleteId }: StudioAthleteParamsDto,
    @Query() { eventId }: StudioEventQueryDto): Promise<StudioSavedDto> {
    return this.studio.changePhoto(await this.access.forParticipant(req, eventId), athleteId);
  }
}
