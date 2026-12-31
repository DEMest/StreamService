import { globalPageSql, GlobalBoutsPage, GlobalBoutsQuery, Position, GlobalFiltersDto, globalFiltersSql } from './global-bouts';
import { calendarSelect, eventCalendar } from './event-calendar';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { posix } from 'node:path';
import type { TimingDto } from '../bridge/bridge.dto';
import { publicOverlay } from '../bridge/overlay';
import { multiviewLayout } from '../common/viewer-layout.dto';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, toCursorPage } from '../common/api/cursor';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { BOUT_PREVIEW, boutInterruption } from '../recording/bout-recording-path';
import { DOWNLOAD_FILE, VOD_PLAYLIST } from '../recording/hls-vod';
import { boutPlaybackWindow, UWW_PADDING_MS } from '../recording/recording-timeline';
import { canServeMedia, canView, liveHlsUrl } from '../stream/stream-access';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { athleteHistory, ProfileFilter } from './athlete-history';
import { athleteConditions, athleteInEventBoutsSql, boutFeedFiltersSql, eventBoutsSql } from './bout-feed-filters';
import { BoutFeedPage, boutFeedPageSql, readBoutCursor } from './bout-feed-order';
import type { BoutRecordingTimingDto } from './bout-recording-timing.dto';
import {
  AthleteProfileDto, BoutAthleteSuggestionDto, BoutAthleteSuggestionQueryDto, BoutCardDto, BoutFeedPageDto,
  BoutFeedQueryDto, BoutFilterOptionsDto, BoutRecordingDto, BoutScoreDto, EventAthleteDto,
  EventCardDto, EventDetailDto, EventFeedPageDto, EventFeedQueryDto, EventVenueDto, EventVenueSummaryDto,
} from './event-feed.dto';
import { EventFeedPosition, eventFeedPage } from './event-feed-page';
import { eventPartnerSelect, toEventPartner } from './event-partner';
import { eventStatus } from './event-status';
import { publicEventWhere } from './event-visibility';
import { boutResultSelect, recentScoreActions, toBoutResult, toRecentScoreActions } from './scoreboard.service';

const FEED_URL = '/api/v1/public/events';

const athleteSelect = {
  id: true, orgId: true, firstName: true, lastName: true, school: true, birthYear: true, photoPath: true,
} satisfies Prisma.AthleteSelect;

const scoreSelect = {
  ...boutResultSelect,
  redAthlete: { select: athleteSelect },
  blueAthlete: { select: athleteSelect },
} satisfies Prisma.BoutSelect;

const venueSummarySelect = { id: true, number: true, name: true } satisfies Prisma.VenueSelect;

export const venueSelect = {
  ...venueSummarySelect,
  quad: true,
  stream: {
    select: {
      orgId: true, slug: true, isPublic: true, isLive: true, previewImagePath: true, feedMode: true,
      org: { select: { slug: true } },
    },
  },
} satisfies Prisma.VenueSelect;

const readyBoutRecordings = {
  where: { manifestPath: { not: null } },
  select: {
    startedAt: true, endedAt: true, manifestPath: true, quad: true,
    broadcast: { select: { stream: { select: { orgId: true, isPublic: true, previewKey: true } } } },
  },
} satisfies Prisma.Bout$recordingsArgs;

const eventTimingSelect = { startedAt: true, endedAt: true } satisfies Prisma.EventSelect;

export const eventCardSelect = {
  id: true, orgId: true, title: true, sport: true, birthYearFrom: true, birthYearTo: true, level: true,
  ...calendarSelect, city: true, address: true, regionCode: true, posterPath: true,
  ...eventTimingSelect,
} satisfies Prisma.EventSelect;

export const liveBouts = {
  where: { startedAt: { not: null }, endedAt: null },
  orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
  select: scoreSelect,
} satisfies Prisma.Event$boutsArgs;

type EventRow = Prisma.EventGetPayload<{ select: typeof eventCardSelect }>;
type VenueRow = Prisma.VenueGetPayload<{ select: typeof venueSelect }>;
type ScoreRow = Prisma.BoutGetPayload<{ select: typeof scoreSelect }>;
type AthleteRow = Prisma.AthleteGetPayload<{ select: typeof athleteSelect }>;
type EventIdentity = Pick<EventRow, 'id' | 'orgId'>;
type EventTiming = Pick<EventRow, keyof typeof eventTimingSelect>;
type RecordedBout = Prisma.BoutGetPayload<{
  select: { startedAt: true; endedAt: true; recordings: typeof readyBoutRecordings };
}>;

function availableRecording(bout: RecordedBout, orgId: string, key?: string) {
  return bout.startedAt && bout.endedAt && bout.recordings.find((recording) => {
    const { stream } = recording.broadcast;
    return recording.startedAt.getTime() === bout.startedAt?.getTime()
      && recording.endedAt?.getTime() === bout.endedAt?.getTime()
      && stream.orgId === orgId && canServeMedia(stream, key);
  });
}

function recordingMedia(
  bout: RecordedBout & { id: string; _count: { timing: number } }, event: EventIdentity,
): BoutRecordingDto | null {
  const recording = availableRecording(bout, event.orgId);
  if (!recording?.endedAt || !recording.manifestPath) return null;
  const base = `${FEED_URL}/${event.id}/bouts/${bout.id}/recording/${recording.endedAt.getTime()}`;
  return {
    hlsUrl: `${base}/${VOD_PLAYLIST}`, previewUrl: `${base}/${BOUT_PREVIEW}`, quad: recording.quad,
    ...(bout._count.timing > 0 && { hasTiming: true }),
    ...(boutInterruption(recording.manifestPath) && { partial: true }),
  };
}

function isVenueLive(stream: NonNullable<VenueRow['stream']>, event: EventTiming): boolean {
  return stream.isLive && eventStatus(event) === 'live';
}

function eventNotFound(): ApiException {
  return new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
}

function recordingNotFound(): ApiException {
  return new ApiException(HttpStatus.NOT_FOUND, 'RECORDING_NOT_FOUND', 'Запись схватки не найдена');
}

function imageNotFound(): ApiException {
  return new ApiException(HttpStatus.NOT_FOUND, 'IMAGE_NOT_FOUND', 'Изображение не найдено');
}

export function toEventCard(event: EventRow, subscribed: boolean): EventCardDto {
  const {
    id, title, sport, birthYearFrom, birthYearTo, level, city, address, regionCode,
  } = event;
  const status = eventStatus(event);
  return {
    id, title, sport, birthYearFrom, birthYearTo, level, city, address, regionCode, ...eventCalendar(event),
    posterUrl: event.posterPath ? `${FEED_URL}/${id}/poster` : null,
    isLive: status === 'live',
    status,
    subscribed,
  };
}

function toAthlete(athlete: AthleteRow | null, event: EventIdentity, catalog = false): EventAthleteDto | null {
  if (!athlete || athlete.orgId !== event.orgId) return null;
  const { id, firstName, lastName, birthYear, school, photoPath } = athlete;
  return {
    id, firstName, lastName, birthYear: catalog ? null : birthYear, school,
    photoUrl: photoPath ? `${FEED_URL}/${event.id}/athletes/${id}/photo` : null,
  };
}

function toScore(bout: ScoreRow, event: EventIdentity, catalog = false) {
  return {
    ...toBoutResult(bout),
    redAthlete: toAthlete(bout.redAthlete, event, catalog),
    blueAthlete: toAthlete(bout.blueAthlete, event, catalog),
    ...(bout.quickStart && { redLabel: bout.redLabel, blueLabel: bout.blueLabel }),
  };
}

export function liveScores(
  event: EventIdentity,
  bouts: ScoreRow[],
  catalog = false,
): Map<string, BoutScoreDto> {
  const scores = new Map<string, BoutScoreDto>();
  for (const bout of bouts) {
    if (!scores.has(bout.venueId)) scores.set(bout.venueId, toScore(bout, event, catalog));
  }
  return scores;
}

function publicStream<T extends Pick<NonNullable<VenueRow['stream']>, 'orgId' | 'isPublic'>>(
  { stream }: { stream: T | null }, orgId: string,
) {
  // FK на Stream не обеспечивает совпадение организаций.
  return stream?.orgId === orgId && canView({ isPublic: stream.isPublic, previewKey: null }) ? stream : null;
}

export function venueMedia(
  venue: VenueRow, event: EventIdentity & EventTiming,
): Pick<EventVenueDto, 'hlsUrl' | 'thumbnailUrl' | 'quad'> {
  const stream = publicStream(venue, event.orgId);
  if (!stream) return { hlsUrl: null, thumbnailUrl: null, quad: null };
  const quad = stream.feedMode === 'composite' && venue.quad !== null && venue.quad >= 1 && venue.quad <= 4
    ? venue.quad : null;
  const isLive = isVenueLive(stream, event);
  return {
    hlsUrl: isLive ? liveHlsUrl(stream.org.slug, stream.slug, { isPublic: true, previewKey: null }) : null,
    thumbnailUrl: isLive || stream.previewImagePath
      ? `${FEED_URL}/${event.id}/venues/${venue.id}/thumbnail` : null,
    quad,
  };
}

function cardSelect(accountId?: string) {
  return {
    ...scoreSelect, arenaStage: true, scheduledAt: true, sequence: true, weightClass: true,
    scoreActions: recentScoreActions, recordings: readyBoutRecordings,
    venue: { select: venueSelect },
    _count: { select: { likes: true, timing: true } },
    likes: accountId ? { where: { accountId }, select: { accountId: true } } : false,
  } satisfies Prisma.BoutSelect;
}

function toCard(bout: Prisma.BoutGetPayload<{ select: ReturnType<typeof cardSelect> }>, event: EventIdentity & EventTiming, catalog = false): BoutCardDto {
  return {
    ...toScore(bout, event, catalog),
    stage: bout.arenaStage ?? undefined,
    winner: bout.endedAt && (bout.winner === 'red' || bout.winner === 'blue') ? bout.winner : null,
    liked: Boolean(bout.likes?.length),
    likeCount: bout._count.likes,
    recentActions: toRecentScoreActions(bout.scoreActions, bout.scoreboardRevision),
    scheduledAt: bout.scheduledAt,
    sequence: bout.sequence,
    weightClass: bout.weightClass,
    venueNumber: bout.venue.number,
    recording: recordingMedia(bout, event),
    ...venueMedia(bout.venue, event),
  };
}

@Injectable()
export class EventFeedService {
  constructor(
    private prisma: PrismaService,
    private images: ImageService,
    private thumbnails: ThumbnailService,
    private s3: S3Service,
  ) {}

  async listEvents(query: EventFeedQueryDto, accountId?: string, subscribedOnly = false): Promise<EventFeedPageDto> {
    const { sql, filtersKey } = eventFeedPage(query, accountId, subscribedOnly);
    return this.prisma.$transaction(async (db) => {
      const positions = await db.$queryRaw<EventFeedPosition[]>(sql);
      const page = toCursorPage(positions, query.limit, ({ id, startsOn, subscribed }) => ({
        id, startsOn: startsOn.toISOString().slice(0, 10), filtersKey,
        subscribed: accountId ? subscribed : undefined,
      }));
      if (!page.items.length) return { items: [], nextCursor: null };

      const events = await db.event.findMany({
        where: { ...publicEventWhere, id: { in: page.items.map(({ id }) => id) } },
        select: {
          ...eventCardSelect,
          venues: {
            orderBy: { number: 'asc' },
            select: { ...venueSummarySelect, stream: { select: { orgId: true, isPublic: true, isLive: true } } },
          },
          bouts: liveBouts,
        },
      });
      const cards = new Map(events.map((event) => [event.id, event]));
      const items = page.items.flatMap(({ id, subscribed }) => {
        const event = cards.get(id);
        if (!event) return [];
        const card = toEventCard(event, subscribed);
        const scores = liveScores(event, event.bouts);
        return [{
          ...card,
          ...(card.isLive && event.venues.some(venue => publicStream(venue, event.orgId)?.isLive) && { hasLiveVideo: true }),
          venues: card.isLive ? event.venues.map((venue): EventVenueSummaryDto => ({
            id: venue.id, number: venue.number, name: venue.name, liveBout: scores.get(venue.id) ?? null,
          })) : [],
        }];
      });
      return { nextCursor: page.nextCursor, items };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async getEvent(eventId: string, accountId?: string, catalog = false): Promise<EventDetailDto> {
    const event = await this.prisma.event.findFirst({
      where: { ...publicEventWhere, id: eventId },
      select: {
        ...eventCardSelect,
        ...eventPartnerSelect,
        multiviewLayout: true,
        venues: { orderBy: { number: 'asc' }, select: venueSelect },
        bouts: liveBouts,
        subscriptions: accountId ? { where: { accountId }, select: { accountId: true } } : false,
      },
    });
    if (!event) throw eventNotFound();
    const card = toEventCard(event, Boolean(event.subscriptions?.length));
    const scores = liveScores(event, event.bouts, catalog);
    return {
      ...card,
      multiviewLayout: multiviewLayout(event.multiviewLayout, event.venues),
      partner: toEventPartner(event, `${FEED_URL}/${eventId}`),
      venues: event.venues.map((venue) => ({
        id: venue.id, number: venue.number, name: venue.name,
        liveBout: card.isLive ? scores.get(venue.id) ?? null : null,
        ...venueMedia(venue, event),
      })),
    };
  }

  async globalFilters(): Promise<GlobalFiltersDto> {
    const [filters] = await this.prisma.$queryRaw<GlobalFiltersDto[]>(globalFiltersSql);
    return filters;
  }

  async globalBouts(query: GlobalBoutsQuery, accountId?: string): Promise<GlobalBoutsPage> {
    return this.prisma.$transaction(async db => {
      const rows = await db.$queryRaw<Position[]>(globalPageSql(query));
      const page = toCursorPage(rows, query.limit, last => ({ ...last }));
      if (!page.items.length) return { items: [], nextCursor: null };
      const bouts = await db.bout.findMany({
        where: { id: { in: page.items.map(row => row.id) }, event: publicEventWhere },
        select: {
          ...cardSelect(accountId),
          event: { select: { id: true, orgId: true, title: true, sport: true, ...eventTimingSelect, ...eventPartnerSelect } },
        },
      });
      const cards = new Map(bouts.map(bout => {
        const { event } = bout;
        return [bout.id, {
          ...toCard(bout, event, true), eventId: event.id, title: event.title, sport: event.sport,
          partner: toEventPartner(event, `${FEED_URL}/${event.id}`),
        }];
      }));
      return { items: page.items.flatMap(row => cards.get(row.id) ?? []), nextCursor: page.nextCursor };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async listBouts(eventId: string, query: BoutFeedQueryDto, accountId?: string): Promise<BoutFeedPageDto> {
    const cursor = query.cursor === undefined ? undefined : readBoutCursor(query.cursor, eventId);
    const asOf = cursor?.asOf ?? Date.now();
    return this.prisma.$transaction(async (db) => {
      const event = await db.event.findFirst({
        where: { ...publicEventWhere, id: eventId }, select: { id: true, orgId: true, ...eventTimingSelect },
      });
      if (!event) throw eventNotFound();

      const [{ revision, rows }] = await db.$queryRaw<BoutFeedPage[]>(
        boutFeedPageSql(eventId, asOf, query.limit + 1, cursor, boutFeedFiltersSql(query, event.orgId), query.section),
      );
      if (cursor && cursor.revision !== revision) {
        throw new ApiException(HttpStatus.CONFLICT, 'BOUT_FEED_CHANGED', 'Расписание изменилось. Обновите ленту с первой страницы.');
      }
      const page = toCursorPage(rows, query.limit, (last) => ({ ...last, eventId, asOf, revision }));
      if (!page.items.length) return { items: [], nextCursor: null };

      const bouts = await db.bout.findMany({
        where: { eventId, id: { in: page.items.map(({ id }) => id) } },
        select: cardSelect(accountId),
      });
      const cards = new Map(bouts.map(bout => [bout.id, toCard(bout, event, Boolean(query.section))]));
      // Prisma IN не обещает порядок. На RepeatableRead обе выборки видят те же строки.
      return { items: page.items.flatMap(({ id }) => cards.get(id) ?? []), nextCursor: page.nextCursor };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private async recordingForPlayback(eventId: string, boutId: string, endMs: string, key?: string) {
    const bout = await this.prisma.bout.findFirst({
      where: { id: boutId, eventId, event: publicEventWhere, endedAt: new Date(Number(endMs)) },
      select: {
        venueId: true, startedAt: true, endedAt: true, recordings: readyBoutRecordings,
        event: { select: { orgId: true } },
      },
    });
    const recording = bout && availableRecording(bout, bout.event.orgId, key);
    if (!bout || !recording?.manifestPath) throw recordingNotFound();
    return { venueId: bout.venueId, startedAt: recording.startedAt, manifestPath: recording.manifestPath };
  }

  async getBoutRecordingTiming(eventId: string, boutId: string, endMs: string): Promise<BoutRecordingTimingDto> {
    const { venueId, startedAt, manifestPath } = await this.recordingForPlayback(eventId, boutId, endMs);
    const interrupted = boutInterruption(manifestPath);
    // Уточнение результата может прийти уже после остановки таймера.
    const at = interrupted ? { lt: interrupted } : { lte: new Date(Number(endMs) + UWW_PADDING_MS) };
    const venue = await this.prisma.venue.findFirst({
      where: { id: venueId, eventId, event: publicEventWhere },
      select: {
        id: true, eventId: true, name: true, assignmentVersion: true, overlayDelayMs: true,
        overlayEnabled: true, overlayStyle: true, overlayLogoPath: true, overlayBackgroundPath: true,
        timing: { where: { boutId, at }, orderBy: { at: 'asc' }, select: { state: true } },
      },
    });
    if (!venue) throw recordingNotFound();
    const history = venue.timing.map(row => row.state as unknown as TimingDto)
      .filter(p => p?.boutId === boutId && p.venueId === venueId);
    const { videoStartMs, videoEndMs } = boutPlaybackWindow(
      await this.s3.getObjectText(manifestPath), startedAt.getTime(), interrupted?.getTime() ?? Number(endMs),
      !interrupted && history.some(p => p.winner && p.at <= Number(endMs) + 1),
    );
    const points = history.filter(p => p.at <= videoEndMs);
    // Пара могла быть загружена задолго до запуска секундомера.
    const first = points.findIndex(p => p.at > videoStartMs);
    const anchor = first < 0 ? points.length - 1 : first - 1;
    return { videoStartMs, points: points.slice(Math.max(0, anchor)), settings: publicOverlay(venue) };
  }

  async getBoutRecording(eventId: string, boutId: string, endMs: string, file: string, key?: string) {
    if (file !== VOD_PLAYLIST && file !== DOWNLOAD_FILE && file !== BOUT_PREVIEW) throw recordingNotFound();
    const recording = await this.recordingForPlayback(eventId, boutId, endMs, key);
    if (file === VOD_PLAYLIST) {
      return { playlist: await this.s3.getObjectText(recording.manifestPath) };
    }
    const mediaPath = posix.join(posix.dirname(recording.manifestPath), file);
    if (file === BOUT_PREVIEW) {
      const preview = await this.images.serve(mediaPath);
      if (!preview) throw recordingNotFound();
      return { preview };
    }
    return { redirect: await this.s3.getPresignedUrl(mediaPath, {
      expiresInSeconds: 30,
      responseCacheControl: 'private, no-store',
    }) };
  }

  async getBoutFilterOptions(eventId: string): Promise<BoutFilterOptionsDto> {
    return this.prisma.$transaction(async (db) => {
      const orgId = await this.getPublicEventOrgId(db, eventId);
      const [options] = await db.$queryRaw<BoutFilterOptionsDto[]>`
        SELECT ARRAY(
          SELECT DISTINCT b."weightClass" ${eventBoutsSql(eventId)}
            AND b."weightClass" <> '' ORDER BY b."weightClass"
        ) AS "weightClasses", ARRAY(
          SELECT DISTINCT a.school FROM "Athlete" a
          WHERE a."orgId" = ${orgId} AND a.school <> ''
            AND ${athleteInEventBoutsSql(eventId)}
          ORDER BY a.school
        ) AS schools
      `;
      return options;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async suggestBoutAthletes(eventId: string, query: BoutAthleteSuggestionQueryDto): Promise<BoutAthleteSuggestionDto[]> {
    return this.prisma.$transaction(async (db) => {
      const orgId = await this.getPublicEventOrgId(db, eventId);
      if (!query.q?.trim()) return [];
      return db.$queryRaw<BoutAthleteSuggestionDto[]>`
        SELECT a.id, a."lastName", a."firstName", a.school, a."birthYear"
        FROM "Athlete" a
        WHERE a."orgId" = ${orgId} AND ${Prisma.join(athleteConditions(query), ' AND ')}
          AND ${athleteInEventBoutsSql(eventId, query)}
        ORDER BY a."lastName", a."firstName", a.school, a."birthYear", a.id
        LIMIT 12
      `;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private async getPublicEventOrgId(db: Prisma.TransactionClient, eventId: string): Promise<string> {
    const event = await db.event.findFirst({
      where: { ...publicEventWhere, id: eventId }, select: { orgId: true },
    });
    if (!event) throw eventNotFound();
    return event.orgId;
  }

  async getPoster(eventId: string): Promise<Buffer> {
    const event = await this.prisma.event.findFirst({
      where: { ...publicEventWhere, id: eventId }, select: { posterPath: true },
    });
    return this.getImage(event?.posterPath);
  }

  async getAthleteProfile(eventId: string, athleteId: string, query: CursorQueryDto,
    catalog?: ProfileFilter,
  ): Promise<AthleteProfileDto> {
    const global = Boolean(catalog);
    const history = athleteHistory(eventId, athleteId, query, catalog);

    return this.prisma.$transaction(async (db) => {
      const orgId = await this.getPublicEventOrgId(db, eventId);
      const inEvent = { eventId, venue: { eventId } };
      const athlete = await db.athlete.findFirst({
        where: { id: athleteId, orgId, OR: [{ redBouts: { some: inEvent } }, { blueBouts: { some: inEvent } }] },
        select: athleteSelect,
      });
      const profile = toAthlete(athlete, { id: eventId, orgId }, global);
      if (!profile) throw new ApiException(HttpStatus.NOT_FOUND, 'ATHLETE_NOT_FOUND', 'Спортсмен не найден');

      const page = await history(db, orgId);
      const recorded = new Set(page.items.filter(item => item.recorded).map(item => item.id));
      const bouts = page.items.length ? await db.bout.findMany({
        where: { id: { in: page.items.map(({ id }) => id) } },
        select: {
          ...scoreSelect, scheduledAt: true, weightClass: global,
          event: { select: { id: true, title: true, orgId: true, startsOn: global } },
          venue: { select: { number: true } },
        },
      }) : [];
      const order = new Map(page.items.map(({ id }, index) => [id, index]));
      bouts.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      return {
        athlete: profile,
        bouts: {
          items: bouts.map((bout) => ({
            ...toScore(bout, bout.event, global), eventId: bout.event.id, eventTitle: bout.event.title,
            venueNumber: bout.venue.number, scheduledAt: bout.scheduledAt,
            ...(global && {
              weightClass: bout.weightClass ?? undefined,
              hasRecording: recorded.has(bout.id),
              eventDate: bout.event.startsOn?.toISOString().slice(0, 10),
            }),
          })),
          nextCursor: page.nextCursor,
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async getAthletePhoto(eventId: string, athleteId: string): Promise<Buffer> {
    const event = await this.prisma.event.findFirst({
      where: {
        ...publicEventWhere, id: eventId,
        bouts: { some: { venue: { eventId }, OR: [{ redAthleteId: athleteId }, { blueAthleteId: athleteId }] } },
      },
      select: { orgId: true },
    });
    if (!event) throw imageNotFound();
    const athlete = await this.prisma.athlete.findFirst({
      where: { id: athleteId, orgId: event.orgId }, select: { photoPath: true },
    });
    return this.getImage(athlete?.photoPath);
  }

  async getVenueThumbnail(eventId: string, venueId: string): Promise<Buffer> {
    const venue = await this.prisma.venue.findFirst({
      where: { id: venueId, eventId, event: publicEventWhere },
      select: { ...venueSelect, event: { select: { orgId: true, ...eventTimingSelect } } },
    });
    if (!venue) throw imageNotFound();
    const stream = publicStream(venue, venue.event.orgId);
    if (!stream) throw imageNotFound();
    if (isVenueLive(stream, venue.event)) {
      const path = stream.slug ? `${stream.org.slug}/${stream.slug}` : stream.org.slug;
      const snapshot = await this.thumbnails.getSnapshot(path, 'full', `${path}:full`);
      if (snapshot) return snapshot;
    }
    return this.getImage(stream.previewImagePath);
  }

  async getPartnerLogo(eventId: string): Promise<Buffer> {
    const event = await this.prisma.event.findFirst({
      where: { ...publicEventWhere, id: eventId }, select: { partnerLogoPath: true },
    });
    return this.getImage(event?.partnerLogoPath);
  }

  private async getImage(path: string | null | undefined): Promise<Buffer> {
    const image = path && await this.images.serve(path);
    if (!image) throw imageNotFound();
    return image;
  }
}
