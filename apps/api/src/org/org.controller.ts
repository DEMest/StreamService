import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put,
  UnauthorizedException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNoContentResponse, ApiNotFoundResponse, ApiTags } from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { OverviewLayoutDto } from '../common/viewer-layout.dto';
import { OrgService } from './org.service';
import { ManageStream, StreamOperator } from '../stream/stream-management';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtPayload } from '../auth/auth.service';
import { ALLOWED_CHAT_TTL_MINUTES } from '../chat/chat.service';

/**
 * Org-уровневые операции: профиль (для orgSlug/orgName), настройки чата
 * (chatTtlMinutes/chatEnabled — они живут на Organization, не на Stream),
 * и broadcast-мутации (update/delete по broadcastId, tenant-scoped через
 * принадлежность Stream'у этой орги — не через какой-то один «главный» Stream).
 * Всё stream-специфичное (ingest, recording, preview, per-stream chat-clear)
 * живёт на StreamController (`/v1/org/streams/:id/...`).
 */
@Controller('v1/org')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('org_admin')
export class OrgController {
  constructor(private org: OrgService) {}

  /**
   * GET /v1/org/me — идентичность орги (slug/name/chat-настройки).
   * НЕ содержит stream-полей — для деталей конкретного Stream'а используйте
   * GET /v1/org/streams/:id.
   */
  @Get('me')
  getProfile(@CurrentUser() user: JwtPayload) {
    return this.org.getProfile(user.orgId!);
  }

  @Put('overview-layout')
  @HttpCode(204)
  @ApiTags('studio')
  @ApiBearerAuth()
  @ApiCookieAuth('accessCookie')
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  saveOverviewLayout(@CurrentUser() user: JwtPayload, @Body() input: OverviewLayoutDto) {
    if (!user.orgId) throw new UnauthorizedException('Сессия организации не найдена');
    return this.org.saveOverviewLayout(user.orgId, input);
  }

  /**
   * GET /v1/org/ingest-config — куда стримеру пушить: хост и порты SRT/RTMP.
   * Отдаётся в рантайме, чтобы образ web не зависел от адреса стенда
   * (см. ingest-config.ts). Секретов не содержит — ingestKey приходит
   * отдельно, в GET /v1/org/streams/:id.
   */
  @Get('ingest-config')
  getIngestConfig() {
    return this.org.getIngestConfig();
  }

  /**
   * GET /v1/org/storage — метрика хранилища: занято архивом орги, свободно на
   * диске сервера, прогноз «сколько часов записи ещё влезет».
   */
  @Get('storage')
  getStorage(@CurrentUser() user: JwtPayload) {
    return this.org.getStorage(user.orgId!);
  }

  /**
   * PATCH /v1/org/settings — отображаемое имя орги + настройки чата.
   * `name` уникально в БД (409 при занятом имени).
   */
  @Patch('settings')
  updateSettings(
    @CurrentUser() user: JwtPayload,
    @Body() body: { name?: string; chatTtlMinutes?: number; chatEnabled?: boolean },
  ) {
    if (body.name !== undefined && body.name.trim().length === 0) {
      throw new BadRequestException('name must not be empty');
    }
    if (body.chatTtlMinutes !== undefined && !ALLOWED_CHAT_TTL_MINUTES.includes(body.chatTtlMinutes as any)) {
      throw new BadRequestException(`Invalid chatTtlMinutes. Allowed: ${ALLOWED_CHAT_TTL_MINUTES.join(', ')}`);
    }
    return this.org.updateSettings(user.orgId!, body);
  }

  /**
   * PATCH /v1/org/broadcasts/:id — переименовать/описать broadcast.
   * Tenant-scope: broadcast должен принадлежать какому-то Stream'у этой орги
   * (не привязано к конкретному Stream'у в URL — broadcastId уже уникален).
   */
  @Patch('broadcasts/:id')
  @ManageStream('broadcast')
  updateBroadcast(
    @StreamOperator() user: StreamOperator,
    @Param('id') id: string,
    @Body() body: { title?: string; description?: string },
  ) {
    return this.org.updateBroadcast(user.orgId!, id, body, user.executorAccountId);
  }

  /**
   * DELETE /v1/org/broadcasts/:id — удалить broadcast (+ его recording).
   */
  @Delete('broadcasts/:id')
  deleteBroadcast(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.org.deleteBroadcast(user.orgId!, id);
  }

  /**
   * POST /v1/org/broadcasts/:id/preview — заменить превью записи
   * (авто-кадр или предыдущую ручную картинку). Отдельного DELETE нет.
   */
  @Post('broadcasts/:id/preview')
  @ManageStream('broadcast')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  uploadBroadcastPreview(
    @StreamOperator() user: StreamOperator,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG and WebP images are allowed');
    }
    return this.org.uploadBroadcastPreview(user.orgId!, id, file.buffer, user.executorAccountId);
  }

  /**
   * POST /v1/org/image — загрузить картинку организации (multipart `file`).
   * Нормализуется в JPEG 1280×720 и хранится в S3.
   */
  @Post('image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  uploadImage(@CurrentUser() user: JwtPayload, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file uploaded');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG and WebP images are allowed');
    }
    return this.org.uploadImage(user.orgId!, file.buffer);
  }

  /** DELETE /v1/org/image — удалить картинку организации. */
  @Delete('image')
  deleteImage(@CurrentUser() user: JwtPayload) {
    return this.org.deleteImage(user.orgId!);
  }
}
