import { ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { RecordingService } from '../recording/recording.service';
import { S3Service } from '../storage/s3.service';
import * as bcrypt from 'bcrypt';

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
    const passwordHash = await bcrypt.hash(data.password, 10);
    try {
      const org = await this.prisma.organization.create({
        data: { slug: data.slug, name: data.slug, passwordHash },
        select: { id: true, slug: true, name: true, isActive: true, createdAt: true },
      });
      return org;
    } catch (e: any) {
      if (e.code === 'P2002') throw new ConflictException(`Slug '${data.slug}' already taken`);
      throw e;
    }
  }

  async listOrgs() {
    return this.prisma.organization.findMany({
      select: { id: true, slug: true, name: true, isActive: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateOrg(slug: string, data: { name?: string; isActive?: boolean }) {
    try {
      return await this.prisma.organization.update({
        where: { slug },
        data,
        select: { id: true, slug: true, name: true, isActive: true },
      });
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
      const [events, athletes] = await Promise.all([
        tx.event.findMany({
          where: { orgId: org.id, OR: [{ posterPath: { not: null } }, { partnerLogoPath: { not: null } }] },
          select: { posterPath: true, partnerLogoPath: true },
        }),
        tx.athlete.findMany({ where: { orgId: org.id, photoPath: { not: null } }, select: { photoPath: true } }),
      ]);
      const imageKeys = new Set([
        ...events.flatMap((event) => [event.posterPath, event.partnerLogoPath]),
        ...athletes.map((athlete) => athlete.photoPath),
      ]);
      await this.s3.deleteObjects([...imageKeys].filter((key): key is string => key !== null));
      await tx.organization.delete({ where: { id: org.id } });
    }, { timeout: 60_000, maxWait: 10_000 });

    await Promise.all(org.streams.map((stream) => this.mediamtx.deleteStreamPaths(slug, stream.slug)));
    return { ok: true };
  }
}
