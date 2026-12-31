import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { RecordingService } from '../recording/recording.service';
import { studioAssistantConfigured } from '../org/studio-assistant.config';
import { calendarDate } from '../org/studio-event-time';
import { S3Service } from '../storage/s3.service';
import * as bcrypt from 'bcrypt';

const orgSelect = {
  id: true, slug: true, name: true, isActive: true, createdAt: true, secretaryUntil: true,
  studioAssistantEnabled: true, legacyLoginEnabled: true,
} satisfies Prisma.OrganizationSelect;

function adminOrg(org: Prisma.OrganizationGetPayload<{ select: typeof orgSelect }>) {
  return { ...org, studioAssistantConfigured: studioAssistantConfigured() };
}

export type AdminOrgPatch = {
  name?: string;
  isActive?: boolean;
  secretaryUntil?: string | null;
  studioAssistantEnabled?: boolean;
};

function orgChanges(input: AdminOrgPatch): Prisma.OrganizationUpdateInput {
  const data: Prisma.OrganizationUpdateInput = {};
  if (input?.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.trim()) throw new BadRequestException('Укажите название');
    data.name = input.name.trim();
  }
  if (input?.isActive !== undefined) {
    if (typeof input.isActive !== 'boolean') throw new BadRequestException('Некорректный статус организации');
    data.isActive = input.isActive;
  }
  if (input?.studioAssistantEnabled !== undefined) {
    if (typeof input.studioAssistantEnabled !== 'boolean') {
      throw new BadRequestException('Некорректный статус помощника турниров');
    }
    if (input.studioAssistantEnabled && !studioAssistantConfigured()) {
      throw new ConflictException('На сервере не задан ключ DeepSeek');
    }
    data.studioAssistantEnabled = input.studioAssistantEnabled;
  }
  if (input?.secretaryUntil === null) {
    data.secretaryUntil = null;
  } else if (input?.secretaryUntil !== undefined) {
    if (typeof input.secretaryUntil !== 'string') throw new BadRequestException('Укажите дату в формате ГГГГ-ММ-ДД');
    // Администратор выбирает последний оплаченный день, API проверяет now < secretaryUntil.
    const end = calendarDate(input.secretaryUntil);
    end.setUTCDate(end.getUTCDate() + 1);
    data.secretaryUntil = end;
  }
  if (!Object.keys(data).length) throw new BadRequestException('Нет настроек для изменения');
  return data;
}

@Injectable()
export class AdminService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private mediamtx: MediamtxService,
    private recording: RecordingService,
    private s3: S3Service,
  ) {}

  async onModuleInit() {
    const login = process.env.SUPERADMIN_LOGIN || 'admin';
    const password = process.env.SUPERADMIN_PASSWORD || 'adminpass';

    try {
      const existingAdmin = await this.prisma.user.findUnique({
        where: { login },
      });

      if (!existingAdmin) {
        const passwordHash = await bcrypt.hash(password, 10);
        await this.prisma.user.create({
          data: {
            login,
            passwordHash,
            role: 'superadmin',
          },
        });
        console.log(`✅ Суперпользователь '${login}' успешно создан!`);
      } else {
        console.log(`Суперпользователь '${login}' уже существует.`);
      }
    } catch (error) {
      console.error('❌ Ошибка при создании суперпользователя', error);
    }

    // Восстановить путь в MediaMTX для каждого Stream'а.
    try {
      const streams = await this.prisma.stream.findMany({
        select: {
          slug: true, ingestKey: true, recordingEnabled: true,
          org: { select: { slug: true } },
        },
      });
      await Promise.all(streams.map((s) =>
        this.mediamtx.addStreamPaths(s.org.slug, s.slug, s.ingestKey, s.recordingEnabled),
      ));
      if (streams.length > 0) {
        console.log(`✅ Восстановлено путей для ${streams.length} Stream'ов в MediaMTX`);
      }
    } catch (error) {
      console.error('❌ Ошибка при восстановлении путей MediaMTX', error);
    }
  }

  /**
   * Название организации по умолчанию равно логину (slug) — орга сможет
   * поменять его на человекочитаемое из дашборда (PATCH /v1/org/settings),
   * с проверкой на уникальность.
   */
  async createOrg(data: { slug: string; password: string }) {
    if (await this.prisma.authRollout.findUnique({ where: { name: 'organizations' } })) {
      throw new ConflictException('Обновите страницу и выберите владельца организации');
    }
    const passwordHash = await bcrypt.hash(data.password, 10);
    try {
      const org = await this.prisma.organization.create({
        data: { slug: data.slug, name: data.slug, passwordHash },
        select: orgSelect,
      });
      return adminOrg(org);
    } catch (e: any) {
      if (e.code === 'P2002') throw new ConflictException(`Slug '${data.slug}' already taken`);
      throw e;
    }
  }

  async listOrgs() {
    const orgs = await this.prisma.organization.findMany({
      select: orgSelect,
      orderBy: { createdAt: 'desc' },
    });
    return orgs.map(adminOrg);
  }

  async updateOrg(slug: string, input: AdminOrgPatch) {
    const data = orgChanges(input);
    try {
      const org = await this.prisma.organization.update({
        where: { slug },
        data,
        select: orgSelect,
      });
      return adminOrg(org);
    } catch (e: any) {
      if (e.code === 'P2025') throw new NotFoundException(`Org '${slug}' not found`);
      if (e.code === 'P2002') throw new ConflictException(`Name '${data.name}' already taken`);
      throw e;
    }
  }

  async deleteOrg(slug: string) {
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true, streams: { select: { id: true, slug: true } } },
    });
    if (!org) throw new NotFoundException(`Org '${slug}' not found`);

    await this.recording.deleteRecordingsForStreams(org.streams.map((stream) => stream.id));
    await this.prisma.$transaction(async (tx) => {
      // Та же блокировка строки, что у Студии: после выборки картинки не заменятся.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Organization" WHERE id = ${org.id} FOR UPDATE
      `;
      if (!locked) throw new NotFoundException(`Org '${slug}' not found`);
      const [events, athletes, venues] = await Promise.all([
        tx.event.findMany({
          where: { orgId: org.id, OR: [{ posterPath: { not: null } }, { partnerLogoPath: { not: null } }] },
          select: { posterPath: true, partnerLogoPath: true },
        }),
        tx.athlete.findMany({ where: { orgId: org.id, photoPath: { not: null } }, select: { photoPath: true } }),
        tx.venue.findMany({
          where: { event: { orgId: org.id }, OR: [{ overlayLogoPath: { not: null } }, { overlayBackgroundPath: { not: null } }] },
          select: { overlayLogoPath: true, overlayBackgroundPath: true },
        }),
      ]);
      const imageKeys = new Set([
        ...events.flatMap((event) => [event.posterPath, event.partnerLogoPath]),
        ...athletes.map((athlete) => athlete.photoPath),
        ...venues.flatMap(venue => [venue.overlayLogoPath, venue.overlayBackgroundPath]),
      ]);
      await this.s3.deleteObjects([...imageKeys].filter((key): key is string => key !== null));
      await tx.organization.delete({ where: { id: org.id } });
    }, { timeout: 60_000, maxWait: 10_000 });

    await Promise.all(org.streams.map((stream) => this.mediamtx.deleteStreamPaths(slug, stream.slug)));
    return { ok: true };
  }
}
