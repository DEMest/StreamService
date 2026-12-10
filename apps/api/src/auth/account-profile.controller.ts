import {
  BadRequestException, Body, Controller, Delete, Get, Header, Patch, Put, StreamableFile, UploadedFile,
  UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiBody, ApiConflictResponse, ApiConsumes, ApiCookieAuth,
  ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorDto } from '../common/api/api-error';
import { AccountGuard, CurrentAccountId } from './account-identity';
import { AccountProfileService } from './account-profile.service';
import { AccountAvatarUploadDto, AccountProfileDto, AccountProfileUpdateDto } from './account.dto';
import { LogoutDto } from './auth.dto';
import { JwtAuthGuard } from './jwt-auth.guard';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

function isAvatarImage(file: Express.Multer.File): boolean {
  const data = file.buffer;
  switch (file.mimetype) {
    case 'image/jpeg':
      return data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case 'image/png':
      return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
    default:
      return false;
  }
}

@ApiTags('profile')
@ApiCookieAuth('accessCookie')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ApiErrorDto })
@ApiForbiddenResponse({ type: ApiErrorDto })
@UseGuards(JwtAuthGuard, AccountGuard)
@Controller('v1/me')
export class AccountProfileController {
  constructor(private readonly profiles: AccountProfileService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: AccountProfileDto })
  get(@CurrentAccountId() id: string): Promise<AccountProfileDto> {
    return this.profiles.get(id);
  }

  @Patch()
  @ApiOkResponse({ type: AccountProfileDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  rename(@CurrentAccountId() id: string, @Body() input: AccountProfileUpdateDto): Promise<AccountProfileDto> {
    return this.profiles.rename(id, input.displayName);
  }

  @Get('avatar')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } })
  @ApiNotFoundResponse({ type: ApiErrorDto })
  async avatar(@CurrentAccountId() id: string): Promise<StreamableFile> {
    return new StreamableFile(await this.profiles.avatar(id), { type: 'image/jpeg' });
  }

  @Put('avatar')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: AccountAvatarUploadDto })
  @ApiOkResponse({ type: LogoutDto })
  @ApiBadRequestResponse({ type: ApiErrorDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }))
  async uploadAvatar(@CurrentAccountId() id: string, @UploadedFile() file: Express.Multer.File): Promise<LogoutDto> {
    if (!file || !isAvatarImage(file)) throw new BadRequestException('Выберите изображение JPEG, PNG или WebP');
    await this.profiles.uploadAvatar(id, file.buffer);
    return { ok: true };
  }

  @Delete('avatar')
  @ApiOkResponse({ type: LogoutDto })
  @ApiConflictResponse({ type: ApiErrorDto })
  async deleteAvatar(@CurrentAccountId() id: string): Promise<LogoutDto> {
    await this.profiles.deleteAvatar(id);
    return { ok: true };
  }
}
