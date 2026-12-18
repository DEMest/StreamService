import {
  BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query,
  StreamableFile, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCookieAuth,
  ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse,
  ApiServiceUnavailableResponse, ApiTags, ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { JwtPayload } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ApiErrorDto } from '../common/api/api-error';
import { MultiviewLayoutDto } from '../common/viewer-layout.dto';
import { CursorQueryDto } from '../common/api/cursor';
import { EventBoutParamsDto, EventParamsDto, EventVenueParamsDto } from '../event/event-feed.dto';
import { EventPartnerDto } from '../event/event-partner.dto';
import {
  StudioAthleteInputDto, StudioAthleteParamsDto, StudioBoutInputDto, StudioTournamentDto, StudioEventInputDto,
  StudioEventPageDto, StudioImageInputDto, StudioImportedDto, StudioImportDto, StudioPartnerInputDto,
  StudioAssistantInputDto, StudioAssistantStatusDto, StudioSavedDto, StudioVenueInputDto,
} from './studio-event.dto';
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
  constructor(private readonly studio: StudioEventService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioEventPageDto })
  list(@CurrentUser() user: JwtPayload, @Query() query: CursorQueryDto): Promise<StudioEventPageDto> {
    return this.studio.list(organization(user), query);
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

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: StudioTournamentDto })
  get(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<StudioTournamentDto> {
    return this.studio.get(organization(user), eventId);
  }

  @Patch(':eventId')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  update(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @Body() input: StudioEventInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.update(organization(user), eventId, input);
  }

  @Post(':eventId/publish')
  @HttpCode(200)
  @ApiOkResponse({ type: StudioSavedDto })
  publish(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<StudioSavedDto> {
    return this.studio.publish(organization(user), eventId);
  }

  @Delete(':eventId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteEvent(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<void> {
    return this.studio.deleteEvent(organization(user), eventId);
  }

  @Put(':eventId/multiview-layout')
  @HttpCode(204)
  @ApiNoContentResponse()
  saveLayout(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @Body() input: MultiviewLayoutDto,
  ) {
    return this.studio.saveLayout(organization(user), eventId, input);
  }

  @Post(':eventId/venues')
  @ApiCreatedResponse({ type: StudioSavedDto })
  createVenue(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @Body() input: StudioVenueInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveVenue(organization(user), eventId, input);
  }

  @Patch(':eventId/venues/:venueId')
  @ApiOkResponse({ type: StudioSavedDto })
  updateVenue(
    @CurrentUser() user: JwtPayload, @Param() { eventId, venueId }: EventVenueParamsDto, @Body() input: StudioVenueInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveVenue(organization(user), eventId, input, venueId);
  }

  @Delete(':eventId/venues/:venueId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteVenue(@CurrentUser() user: JwtPayload, @Param() { eventId, venueId }: EventVenueParamsDto): Promise<void> {
    return this.studio.deleteVenue(organization(user), eventId, venueId);
  }

  @Post(':eventId/bouts')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiCreatedResponse({ type: StudioSavedDto })
  createBout(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @Body() input: StudioBoutInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveBout(organization(user), eventId, input);
  }

  @Patch(':eventId/bouts/:boutId')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  updateBout(
    @CurrentUser() user: JwtPayload, @Param() { eventId, boutId }: EventBoutParamsDto, @Body() input: StudioBoutInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.saveBout(organization(user), eventId, input, boutId);
  }

  @Delete(':eventId/bouts/:boutId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteBout(
    @CurrentUser() user: JwtPayload, @Param() { eventId, boutId }: EventBoutParamsDto,
  ): Promise<void> {
    return this.studio.deleteBout(organization(user), eventId, boutId);
  }

  @Post(':eventId/bouts/import')
  @HttpCode(200)
  @ApiOkResponse({ type: StudioImportedDto })
  importBouts(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @Body() input: StudioImportDto,
  ): Promise<StudioImportedDto> {
    return this.studio.importBouts(organization(user), eventId, input);
  }

  @Patch('athletes/:athleteId')
  @ApiServiceUnavailableResponse({ type: ApiErrorDto, description: 'Не удалось проверить новую привязку к каталогу.' })
  @ApiOkResponse({ type: StudioSavedDto })
  updateAthlete(
    @CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto, @Body() input: StudioAthleteInputDto,
  ): Promise<StudioSavedDto> {
    return this.studio.updateAthlete(organization(user), athleteId, input);
  }

  @Delete('athletes/:athleteId')
  @HttpCode(204)
  @ApiNoContentResponse()
  deleteAthlete(@CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto): Promise<void> {
    return this.studio.deleteAthlete(organization(user), athleteId);
  }

  @Get(':eventId/poster')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPoster(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPoster(organization(user), eventId), { type: 'image/jpeg' });
  }

  @Post(':eventId/poster')
  @HttpCode(200)
  @UseInterceptors(imageUpload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioImageInputDto })
  @ApiOkResponse({ type: StudioSavedDto })
  uploadPoster(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<StudioSavedDto> {
    return this.studio.changePoster(organization(user), eventId, imageFile(file));
  }

  @Delete(':eventId/poster')
  @ApiOkResponse({ type: StudioSavedDto })
  removePoster(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<StudioSavedDto> {
    return this.studio.changePoster(organization(user), eventId);
  }

  @Put(':eventId/partner')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 2 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioPartnerInputDto })
  @ApiOkResponse({ type: EventPartnerDto })
  savePartner(
    @CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto,
    @Body() input: StudioPartnerInputDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<EventPartnerDto> {
    return this.studio.savePartner(organization(user), eventId, input, file && imageFile(file));
  }

  @Delete(':eventId/partner')
  @HttpCode(204)
  @ApiNoContentResponse()
  deletePartner(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<void> {
    return this.studio.deletePartner(organization(user), eventId);
  }

  @Get(':eventId/partner/logo')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPartnerLogo(@CurrentUser() user: JwtPayload, @Param() { eventId }: EventParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPartnerLogo(organization(user), eventId), { type: 'image/jpeg' });
  }

  @Get('athletes/:athleteId/photo')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ content: jpeg })
  async getPhoto(@CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto): Promise<StreamableFile> {
    return new StreamableFile(await this.studio.getPhoto(organization(user), athleteId), { type: 'image/jpeg' });
  }

  @Post('athletes/:athleteId/photo')
  @HttpCode(200)
  @UseInterceptors(imageUpload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: StudioImageInputDto })
  @ApiOkResponse({ type: StudioSavedDto })
  uploadPhoto(
    @CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto, @UploadedFile() file?: Express.Multer.File,
  ): Promise<StudioSavedDto> {
    return this.studio.changePhoto(organization(user), athleteId, imageFile(file));
  }

  @Delete('athletes/:athleteId/photo')
  @ApiOkResponse({ type: StudioSavedDto })
  removePhoto(@CurrentUser() user: JwtPayload, @Param() { athleteId }: StudioAthleteParamsDto): Promise<StudioSavedDto> {
    return this.studio.changePhoto(organization(user), athleteId);
  }
}
