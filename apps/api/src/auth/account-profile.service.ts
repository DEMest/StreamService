import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import type { AccountProfileDto } from './account.dto';

const AVATAR_SIZE = 320;
const profileSelect = {
  id: true, email: true, displayName: true, avatarPath: true, publicId: true, publicProfile: true,
} satisfies Prisma.AccountSelect;

function profile(account: Prisma.AccountGetPayload<{ select: typeof profileSelect }>): AccountProfileDto {
  const { avatarPath, ...fields } = account;
  return { ...fields, avatarUrl: avatarPath ? '/api/v1/me/avatar' : null };
}

@Injectable()
export class AccountProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
  ) {}

  async get(id: string): Promise<AccountProfileDto> {
    return profile(await this.prisma.account.findUniqueOrThrow({ where: { id }, select: profileSelect }));
  }

  async rename(id: string, displayName: string): Promise<AccountProfileDto> {
    return profile(await this.prisma.account.update({ where: { id }, data: { displayName }, select: profileSelect }));
  }

  async avatar(id: string): Promise<Buffer> {
    const { avatarPath } = await this.prisma.account.findUniqueOrThrow({ where: { id }, select: { avatarPath: true } });
    const data = avatarPath ? await this.images.serve(avatarPath) : null;
    if (!data) throw new NotFoundException('Фото профиля не найдено');
    return data;
  }

  async uploadAvatar(id: string, image: Buffer): Promise<void> {
    const key = `images/account/${id}/${randomUUID()}.jpg`;
    await this.images.upload(key, image, AVATAR_SIZE, AVATAR_SIZE);
    try {
      await this.replaceAvatar(id, key);
    } catch (error) {
      await this.images.delete(key);
      throw error;
    }
  }

  async deleteAvatar(id: string): Promise<void> {
    await this.replaceAvatar(id, null);
  }

  private async replaceAvatar(id: string, nextPath: string | null): Promise<void> {
    const { avatarPath } = await this.prisma.account.findUniqueOrThrow({ where: { id }, select: { avatarPath: true } });
    const updated = await this.prisma.account.updateMany({
      where: { id, avatarPath },
      data: { avatarPath: nextPath },
    });
    if (updated.count !== 1) throw new ConflictException('Фото профиля уже изменилось');
    if (avatarPath) await this.images.delete(avatarPath);
  }
}
