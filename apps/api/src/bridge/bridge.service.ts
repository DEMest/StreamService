import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Prisma, type BridgeConnection, type Event, type Venue } from '@prisma/client';
import { publicEventWhere } from '../event/event-visibility';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { ScoreboardGateway } from '../event/scoreboard.gateway';
import { secretarySelect, secretaryUntil, subscribedBoardOrg } from '../org/secretary-access-policy';
import { executorFilter, type EventAccess } from '../org/studio-event-access';
import { inStudioOrg } from '../org/studio-transaction';
import { PrismaService } from '../prisma/prisma.service';
import { arenaPrefix, ArenaSync } from './arena-sync';
import type { ArenaItemDto, BridgeStatusDto, MappingDto, OverlayImageParamsDto, PreviewDto, SyncDto, SyncResponseDto, TimingDto } from './bridge.dto';
import { checkTemplate, overlayImage, overlaySettings, publicOverlay, type OverlayFiles } from './overlay';
import { persistTiming, resetTiming } from './timing';

type Tournament = Event & { bridge: BridgeConnection | null; venues: Venue[] };
type Session = {
  id: string;
  tokenHash: string;
  sequence: number;
  lastSeen: number;
  arenaOnline: boolean;
  events: ArenaItemDto[];
  mats: ArenaItemDto[];
  latest: Map<string, TimingDto>;
  preview: Map<string, PreviewDto>;
  errors: Map<string, string>;
};

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const include = { venues: { orderBy: { number: 'asc' } }, bridge: true, org: secretarySelect.org } as const;

function mapping({ id, number, name, arenaMatId, scoreSource, assignmentVersion }: Venue) {
  return { id, number, name, matId: arenaMatId, source: scoreSource, assignmentVersion };
}

function denied(): never {
  throw new UnauthorizedException('Проверьте код или подключите Bridge заново');
}

@Injectable()
export class BridgeService {
  // При перезапуске API сессия недействительна. Устройство открывает новую по
  // сохранённому ключу и запрашивает актуальную пару вместо повтора очереди.
  private sessions = new Map<string, Session>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: EventLifecycleService,
    private readonly gateway: ScoreboardGateway,
    private readonly images: ImageService,
    private readonly s3: S3Service,
  ) {}

  private async tournament(
    tx: Prisma.TransactionClient, { orgId, executorAccountId }: EventAccess, id: string, operation: 'status' | 'revoke' | 'use' = 'use',
  ) {
    const event = await tx.event.findFirst({
      where: { id, orgId, ...executorFilter(executorAccountId), org: { isActive: true } }, include,
    });
    if (!event) throw new NotFoundException('Турнир не найден');
    const subscribed = (secretaryUntil(event.org)?.getTime() ?? 0) > Date.now();
    if (!subscribed && operation === 'use') throw new ForbiddenException('Для UWW подключите борцовское табло');
    return { ...event, subscribed };
  }

  private change<T>(
    access: EventAccess, id: string, run: (tx: Prisma.TransactionClient, event: Tournament) => Promise<T>,
    operation: 'use' | 'revoke' = 'use',
  ) {
    return inStudioOrg(this.prisma, access.orgId, async tx => {
      // Совпадает с порядком ручного пульта. Проверяем исполнителя после ожидания.
      await tx.$queryRaw`
        SELECT v.id FROM "Venue" v JOIN "Event" e ON e.id = v."eventId"
        WHERE e.id = ${id} AND e."orgId" = ${access.orgId}
        ORDER BY v.id FOR NO KEY UPDATE OF v
      `;
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${id} AND "orgId" = ${access.orgId} FOR NO KEY UPDATE`;
      return run(tx, await this.tournament(tx, access, id, operation));
    });
  }

  private async issuerHasAccess(orgId: string, { eventId, issuedBy }: BridgeConnection) {
    if (!issuedBy) return true;
    return !!await this.prisma.event.findUnique({
      where: { id: eventId, orgId, ...executorFilter(issuedBy) }, select: { id: true },
    });
  }

  async status(access: EventAccess, id: string): Promise<BridgeStatusDto> {
    const { bridge, venues, subscribed } = await this.tournament(this.prisma, access, id, 'status');
    if (!subscribed) return {
      subscriptionRequired: true, canRevoke: !!(bridge?.tokenHash || bridge?.codeHash) || venues.some(v => v.scoreSource === 'uww'),
      paired: false, lastSeen: null, arenaOnline: false, events: [], mats: [], arenaEventId: null,
      imported: 0, importVersion: 0, venues: [],
    };
    const paired = !!bridge?.tokenHash && await this.issuerHasAccess(access.orgId, bridge);
    const active = this.sessions.get(id);
    const session = paired && active?.tokenHash === bridge.tokenHash ? active : undefined;
    const arenaEventId = bridge?.arenaEventId ?? null;
    const imported = arenaEventId ? await this.prisma.bout.count({
      where: { eventId: id, event: { orgId: access.orgId }, externalId: { startsWith: arenaPrefix(arenaEventId) } },
    }) : 0;
    return {
      paired, lastSeen: session?.lastSeen ?? null, arenaOnline: !!session?.arenaOnline,
      events: session?.events ?? [], mats: session?.mats ?? [], arenaEventId, imported,
      importVersion: bridge?.importVersion ?? 0,
      venues: venues.map(v => ({
        ...mapping(v), ...overlaySettings(v, true),
        preview: session?.preview.get(v.id), error: session?.errors.get(v.arenaMatId),
      })),
    };
  }

  code(access: EventAccess, id: string) {
    return this.change(access, id, async (tx, event) => {
      if (event.bridge?.tokenHash) throw new ConflictException('Сначала отзовите доступ предыдущего компьютера');
      if (event.endedAt) throw new ConflictException('Турнир завершён');
      const code = randomBytes(6).toString('hex').toUpperCase();
      const expiresAt = Date.now() + 5 * 60000;
      const data = { codeHash: hash(code), codeExpiresAt: new Date(expiresAt), issuedBy: access.executorAccountId ?? null };
      await tx.bridgeConnection.upsert({ where: { eventId: id }, create: { eventId: id, ...data }, update: data });
      return { code, expiresAt };
    });
  }

  async revoke(access: EventAccess, id: string) {
    const resets = await this.change(access, id, async (tx, event) => {
      await tx.bridgeConnection.updateMany({
        where: { eventId: id }, data: { tokenHash: null, codeHash: null, codeExpiresAt: null, issuedBy: null, importVersion: 0 },
      });
      const resets = event.venues.filter(v => v.scoreSource === 'uww').map(resetTiming);
      await tx.venue.updateMany({
        where: { eventId: id, scoreSource: 'uww' },
        data: { scoreSource: 'manual', assignmentVersion: { increment: 1 } },
      });
      for (const point of resets) await persistTiming(tx, point);
      return resets;
    }, 'revoke');
    this.sessions.delete(id);
    for (const point of resets) this.gateway.publishTiming(id, point);
    return { ok: true };
  }

  async select(access: EventAccess, id: string, arenaEventId: string) {
    const session = this.sessions.get(id);
    await this.change(access, id, async (tx, event) => {
      if (!event.bridge?.tokenHash || session?.tokenHash !== event.bridge.tokenHash ||
          !session.events.some(e => e.id === arenaEventId)) {
        throw new BadRequestException('Выберите соревнование из списка Bridge');
      }
      if (event.venues.some(v => v.scoreSource === 'uww')) throw new ConflictException('Сначала отключите публикацию');
      if (event.bridge.arenaEventId && event.bridge.arenaEventId !== arenaEventId &&
          await tx.bout.count({ where: { eventId: id, arenaNumber: { not: null } } })) {
        throw new ConflictException('В турнир уже импортировано другое соревнование');
      }
      await tx.bridgeConnection.update({ where: { eventId: id }, data: { arenaEventId, importVersion: 0 } });
      await tx.venue.updateMany({
        where: { eventId: id, arenaMatId: { not: null } },
        data: { arenaMatId: null, assignmentVersion: { increment: 1 } },
      });
    });
    session.mats = [];
    session.preview.clear();
    session.errors.clear();
    return { ok: true };
  }

  importSchedule(access: EventAccess, id: string) {
    return this.change(access, id, async (tx, event) => {
      if (event.endedAt || !event.bridge?.tokenHash || !event.bridge.arenaEventId || !event.venues.some(v => v.arenaMatId)) {
        throw new ConflictException('Подключите Bridge и выберите ковры действующего турнира');
      }
      await tx.bridgeConnection.update({ where: { eventId: id }, data: { importVersion: { increment: 1 } } });
      return { ok: true };
    });
  }

  async image({ eventId, venueId, slot }: OverlayImageParamsDto, access?: EventAccess) {
    const venue = await this.prisma.venue.findFirst({
      where: {
        id: venueId, eventId, ...(access
          ? { event: { orgId: access.orgId, ...executorFilter(access.executorAccountId), org: subscribedBoardOrg() } }
          : { event: publicEventWhere, scoreSource: 'uww', overlayEnabled: true, overlayStyle: { not: Prisma.DbNull } }),
      },
      select: { overlayLogoPath: true, overlayBackgroundPath: true },
    });
    const key = slot === 'logo' ? venue?.overlayLogoPath : venue?.overlayBackgroundPath;
    const image = key?.startsWith(`images/overlay/${venueId}/`) && await this.images.serve(key);
    if (!image) throw new NotFoundException('Изображение не найдено');
    return image;
  }

  async venue(access: EventAccess, id: string, input: MappingDto, files: OverlayFiles = {}) {
    checkTemplate(input.overlayStyle?.templateUrl);
    const uploaded: string[] = [];
    const result = await this.saveVenue(access, id, input, files, uploaded).catch(async (err: unknown) => {
      await Promise.all(uploaded.map(key => this.images.delete(key)));
      throw err;
    });
    const session = this.sessions.get(id);
    if (result.remapped) session?.preview.delete(input.venueId);
    if (result.point) {
      session?.latest.set(input.venueId, result.point);
      this.gateway.publishTiming(id, result.point);
    }
    if (result.settings) this.gateway.publishOverlay(id, result.settings);
    await Promise.all(result.retired.map(key => this.images.delete(key)));
    return { ok: true };
  }

  private async saveVenue(access: EventAccess, id: string, input: MappingDto, files: OverlayFiles, uploaded: string[]) {
    const { venueId, assignmentVersion, source, matId, delayMs, overlay } = input;
    const assets: { overlayLogoPath?: string | null; overlayBackgroundPath?: string | null } = {};
    if (input.removeLogo) assets.overlayLogoPath = null;
    if (input.removeBackground) assets.overlayBackgroundPath = null;
    // Загрузка не должна удерживать блокировки ковров и задерживать судейские пакеты.
    if (files.logo || files.background) {
      const event = await this.tournament(this.prisma, access, id);
      const venue = event.venues.find(v => v.id === venueId);
      if (!venue) throw new NotFoundException('Ковёр не найден');
      if (venue.assignmentVersion !== assignmentVersion) throw new ConflictException('Назначение изменилось');
      if (!input.overlayStyle) throw new BadRequestException('Выберите своё оформление');
      for (const slot of ['logo', 'background'] as const) {
        const file = files[slot]?.[0];
        if (!file) continue;
        const key = `images/overlay/${venueId}/${randomUUID()}.webp`;
        const bytes = await overlayImage(file, slot === 'logo');
        uploaded.push(key);
        await this.s3.putObject(key, bytes, 'image/webp');
        assets[slot === 'logo' ? 'overlayLogoPath' : 'overlayBackgroundPath'] = key;
      }
    }
    return this.change(access, id, async (tx, event) => {
      const current = event.venues.find(v => v.id === venueId);
      if (!current) throw new NotFoundException('Ковёр не найден');
      if (current.assignmentVersion !== assignmentVersion) throw new ConflictException('Назначение изменилось');
      if (source === 'secretary' && !event.secretaryProfile) throw new ConflictException('Включите профиль секретаря');
      const remapped = matId !== current.arenaMatId;
      const active = this.sessions.get(id);
      if (matId && remapped && (!event.bridge?.arenaEventId || active?.tokenHash !== event.bridge.tokenHash ||
          !active?.mats.some(m => m.id === matId))) {
        throw new BadRequestException('Выберите ковёр подключённого соревнования');
      }
      if (matId && event.venues.some(v => v.id !== venueId && v.arenaMatId === matId)) {
        throw new ConflictException('Ковёр уже привязан');
      }
      if (source === 'uww' && (event.endedAt || !matId || !event.bridge?.tokenHash || !event.bridge.importVersion)) {
        throw new ConflictException('Подключите Bridge и импортируйте расписание');
      }
      if (current.scoreSource === 'uww' && remapped && source === 'uww') {
        throw new ConflictException('Сначала отключите публикацию');
      }
      const updated = await tx.venue.update({
        where: { id: venueId, eventId: id, assignmentVersion },
        data: {
          arenaMatId: matId, scoreSource: source, overlayDelayMs: delayMs, overlayEnabled: overlay,
          ...assets, overlayStyle: input.overlayStyle === undefined ? undefined
            : input.overlayStyle === null ? Prisma.DbNull : { ...input.overlayStyle },
          assignmentVersion: { increment: 1 },
        },
      });
      const last = this.sessions.get(id)?.latest.get(venueId);
      let point: TimingDto | undefined;
      if (current.scoreSource === 'uww' && source !== 'uww') point = resetTiming(updated);
      else if (source === 'uww' && last?.boutId) point = { ...last, delayMs, overlay };
      if (point && !point.boutId) await persistTiming(tx, point);
      const retired = (['overlayLogoPath', 'overlayBackgroundPath'] as const)
        .flatMap(key => current[key] && current[key] !== updated[key] ? [current[key]] : []);
      const settings = source === 'uww' && event.publishedAt ? publicOverlay(updated) : undefined;
      return { point, remapped, retired, settings };
    });
  }

  async pair(code: string) {
    const token = randomBytes(32).toString('hex');
    const result = await this.prisma.bridgeConnection.updateMany({
      where: {
        codeHash: hash(code), codeExpiresAt: { gt: new Date() }, tokenHash: null,
        event: { endedAt: null, org: subscribedBoardOrg() },
      },
      data: { tokenHash: hash(token), codeHash: null, codeExpiresAt: null },
    });
    if (!result.count) denied();
    return { token };
  }

  private async authorized(header?: string) {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(header ?? '')?.[1];
    if (!token) denied();
    const bridge = await this.prisma.bridgeConnection.findUnique({
      where: { tokenHash: hash(token), event: { org: subscribedBoardOrg() } },
      include: { event: { select: { orgId: true } } },
    });
    if (!bridge || !await this.issuerHasAccess(bridge.event.orgId, bridge)) denied();
    return bridge;
  }

  async session(header: string) {
    const { eventId, tokenHash } = await this.authorized(header);
    const id = randomBytes(24).toString('hex');
    for (const [key, s] of this.sessions) if (Date.now() - s.lastSeen > 3600000) this.sessions.delete(key);
    this.sessions.set(eventId, {
      id, tokenHash, lastSeen: Date.now(), sequence: 0, events: [], mats: [], arenaOnline: false,
      latest: new Map(), preview: new Map(), errors: new Map(),
    });
    return { sessionId: id };
  }

  async sync(header: string, input: SyncDto): Promise<SyncResponseDto> {
    const { eventId, event: { orgId }, tokenHash, issuedBy } = await this.authorized(header);
    const access = { orgId, delegated: !!issuedBy, executorAccountId: issuedBy ?? undefined };
    const session = this.sessions.get(eventId);
    if (!session || session.tokenHash !== tokenHash || session.id !== input.sessionId) {
      throw new ConflictException('Откройте новую сессию');
    }
    if (input.sequence <= session.sequence) throw new BadRequestException('Повторная команда');
    session.sequence = input.sequence;

    const run = async (tx: Prisma.TransactionClient, event: Tournament) => {
      if (event.bridge?.tokenHash !== tokenHash) denied();
      if (session !== this.sessions.get(eventId) || input.sequence !== session.sequence) {
        throw new ConflictException('Сессия изменилась');
      }
      const { arenaEventId, importVersion } = event.bridge;
      const match = !!arenaEventId && arenaEventId === input.arenaEventId;
      const batch = new ArenaSync(tx, this.lifecycle, event, access, arenaEventId, new Map(session.latest));
      if (match && !event.endedAt) {
        if (importVersion) for (const fight of input.fights ?? []) await batch.importFight(fight);
        for (const state of input.states ?? []) {
          if (importVersion || !event.venues.some(v => v.arenaMatId === state.matId && v.scoreSource === 'uww')) {
            await batch.apply(state);
          }
        }
      }
      return { batch, event, match, arenaEventId, importVersion };
    };
    const { batch, event, match, arenaEventId, importVersion } = input.fights?.length || input.states?.length
      ? await this.change(access, eventId, run)
      : await run(this.prisma, await this.tournament(this.prisma, access, eventId));
    session.arenaOnline = input.arenaOnline;
    session.lastSeen = Date.now();
    if (input.events) session.events = input.events;
    if (match && input.mats) session.mats = input.mats;
    for (const [key, preview] of batch.previews) session.preview.set(key, preview);
    for (const item of [...input.states ?? [], ...input.fights ?? []]) {
      if (!event.venues.some(v => v.arenaMatId === item.matId)) continue;
      if (batch.errors[item.matId]) session.errors.set(item.matId, batch.errors[item.matId]);
      else session.errors.delete(item.matId);
    }
    if (event.publishedAt) {
      for (const point of batch.points) {
        session.latest.set(point.venueId, point);
      }
      if (batch.scheduleChanged) this.gateway.scheduleChanged(eventId);
      await this.gateway.publishBridge(eventId, batch.points, batch.updates);
    }
    return {
      eventId, arenaEventId, importVersion, title: event.title, serverTime: Date.now(),
      venues: event.venues.map(mapping), errors: batch.errors,
    };
  }
}
