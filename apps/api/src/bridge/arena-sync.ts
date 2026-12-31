import type { Event, Prisma, Venue } from '@prisma/client';
import { countryCode } from '../catalog/catalog-text';
import { boutStatus } from '../event/bout-status';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import type { EventAccess } from '../org/studio-event-access';
import { checkRoster } from '../org/studio-event.service';
import { saveStudioAthlete } from '../org/studio-schedule';
import { recordWrestlingScore, studioBoutSelect } from '../org/studio-score-state';
import { bindBoutRecording } from '../org/studio-scoreboard.service';
import type { WrestlingScore } from '../org/wrestling-score';
import type { BoardDto, FightDto, FighterDto, MatStateDto, PreviewDto, TimingDto } from './bridge.dto';
import { persistTiming, pointBase, stopped, timingChanged } from './timing';

const athlete = { select: { id: true, orgId: true, lastName: true, countryCode: true } };
const select = {
  ...studioBoutSelect, redAthlete: athlete, blueAthlete: athlete, externalId: true,
  arenaRosterConflict: true, arenaConfirmedAt: true,
  redAthleteId: true, blueAthleteId: true, arenaNumber: true, arenaDiscipline: true, arenaStage: true, arenaAgeGroup: true, scheduledAt: true,
} satisfies Prisma.BoutSelect;
type Pair = Prisma.BoutGetPayload<{ select: typeof select }>;

export function arenaPrefix(arenaEventId: string) {
  return `uww:${arenaEventId}:`;
}

function boardScore(bout: Pair): BoardDto {
  const { redScore, blueScore, redWarnings, blueWarnings } = bout;
  return { redScore, blueScore, redWarnings, blueWarnings };
}

// Один пакет изменений Bridge обрабатывается под блокировками организации, ковров и турнира.
// В память и в комнату зрителей результаты попадают только после коммита.
export class ArenaSync {
  scheduleChanged = false;
  readonly updates = new Map<string, 'bout_score' | 'bout_status'>();
  readonly points: TimingDto[] = [];
  readonly previews = new Map<string, PreviewDto>();
  readonly errors: Record<string, string> = Object.create(null);

  constructor(
    private readonly tx: Prisma.TransactionClient,
    private readonly lifecycle: EventLifecycleService,
    private readonly event: Event & { venues: Venue[] },
    private readonly access: EventAccess,
    private readonly arenaEventId: string,
    private readonly latest: Map<string, TimingDto>,
  ) {}

  private async athleteId(fighter?: FighterDto) {
    if (!fighter) return null;
    return saveStudioAthlete(this.tx, this.event.orgId, { ...fighter, countryCode: countryCode(fighter.countryCode) });
  }

  private find(fightId: string) {
    const { id: eventId, orgId } = this.event;
    return this.tx.bout.findFirst({
      where: { eventId, externalId: arenaPrefix(this.arenaEventId) + fightId, event: { orgId }, venue: { eventId } },
      select,
    });
  }

  async importFight(fight: FightDto) {
    const { id: eventId, venues, publishedAt } = this.event;
    const venue = venues.find(v => v.arenaMatId === fight.matId);
    if (!venue) return;
    let bout = await this.find(fight.id);
    // При изменении углов после старта нельзя продолжать писать UDP-снимки
    // к старым участникам, в том числе после перезапуска API.
    const conflict = async (message: string) => {
      this.errors[fight.matId] = message;
      if (bout && !bout.arenaRosterConflict) {
        await this.tx.bout.update({ where: { id: bout.id, eventId }, data: { arenaRosterConflict: true } });
      }
    };
    const locked = bout && boutStatus(bout) !== 'waiting';
    if (bout && bout.venueId !== venue.id && (locked || !venues.some(v => v.id === bout.venueId && v.arenaMatId))) {
      return conflict('Перенос невозможен. Проверьте уже начатую пару и привязки ковров.');
    }
    const redAthleteId = await this.athleteId(fight.red);
    const blueAthleteId = await this.athleteId(fight.blue);
    if (redAthleteId && (redAthleteId === blueAthleteId || (fight.red.id && fight.red.id === fight.blue?.id))) {
      return conflict('Участники неразличимы. Уточните данные в Arena.');
    }
    await checkRoster(this.tx, this.access, [redAthleteId, blueAthleteId].filter(Boolean));
    const data = {
      redAthleteId, blueAthleteId, venueId: venue.id, sequence: fight.sequence, arenaRosterConflict: false,
      weightClass: fight.weightClass ?? null, arenaNumber: fight.number,
      scheduledAt: fight.scheduledAt ? new Date(fight.scheduledAt) : null,
      arenaDiscipline: fight.discipline ?? null, arenaStage: fight.stage ?? null, arenaAgeGroup: fight.ageGroup ?? null,
    };
    if (!bout) {
      bout = await this.tx.bout.create({
        data: { ...data, eventId, externalId: arenaPrefix(this.arenaEventId) + fight.id }, select,
      });
      this.scheduleChanged = true;
    } else if (locked) {
      if (redAthleteId !== bout.redAthleteId || blueAthleteId !== bout.blueAthleteId) {
        return conflict('После старта изменились углы. Сверьте результат вручную.');
      }
      if (bout.arenaRosterConflict) {
        await this.tx.bout.update({ where: { id: bout.id, eventId }, data: { arenaRosterConflict: false } });
      }
    } else if (Object.entries(data).some(([k, value]) => value?.valueOf() !== bout[k]?.valueOf())) {
      bout = await this.tx.bout.update({
        where: { id: bout.id, eventId, scoreboardRevision: bout.scoreboardRevision },
        data: { ...data, scoreboardRevision: { increment: 1 } }, select,
      });
      this.scheduleChanged = true;
    }
    if (fight.result && venue.scoreSource === 'uww' && publishedAt && redAthleteId && blueAthleteId) {
      const board = { ...boardScore(bout), ...fight.result,
        victoryMethod: fight.result.victoryMethod ?? (fight.result.winner === bout.winner ? bout.victoryMethod : undefined) };
      const at = Date.now();
      if (!bout.arenaConfirmedAt) {
        await this.tx.bout.update({ where: { id: bout.id, eventId }, data: { arenaConfirmedAt: new Date(at) } });
      }
      if (await this.save(bout, board, at, 'arena')) {
        // Позднее подтверждение старой пары не перекрывает новую на видео.
        const last = await this.lastPoint(venue.id);
        if (last?.boutId === bout.id) {
          await this.push({ ...last, ...stopped({ ...last, ...board }), at: Math.max(at, last.at + 1) });
        }
      }
    }
  }

  private async lastPoint(venueId: string) {
    if (!this.latest.has(venueId)) {
      const last = await this.tx.timingPoint.findFirst({
        where: { venueId, venue: { eventId: this.event.id } }, orderBy: { at: 'desc' }, select: { state: true },
      });
      this.latest.set(venueId, last?.state as unknown as TimingDto);
    }
    return this.latest.get(venueId);
  }

  private async push(point: TimingDto, corrected = false) {
    const last = await this.lastPoint(point.venueId);
    const changed = timingChanged(last, point) ||
      (corrected && point.clock?.remainingMs !== last?.clock?.remainingMs);
    if (!changed && point.at - last.at < 6500) return;
    if (changed) await persistTiming(this.tx, point);
    this.latest.set(point.venueId, point);
    this.points.push(point);
  }

  async apply(state: MatStateDto) {
    const { matId, fightId, assignmentVersion, capturedAt, corrected, ...board } = state;
    const { id: eventId, venues, orgId, publishedAt } = this.event;
    const venue = venues.find(v => v.arenaMatId === matId);
    const fail = (message: string) => { this.errors[matId] = message; };
    if (!venue || venue.assignmentVersion !== assignmentVersion) return fail('Обновите привязку ковра');
    const now = Date.now();
    if (capturedAt < now - 15000 || capturedAt > now + 2000) return fail('Проверьте часы и связь с площадкой');
    const bout = await this.find(fightId);
    if (bout?.arenaRosterConflict) return fail('Сверьте углы и повторите импорт расписания');
    const at = Math.min(now, capturedAt);
    const red = bout?.redAthlete?.orgId === orgId ? bout.redAthlete : null;
    const blue = bout?.blueAthlete?.orgId === orgId ? bout.blueAthlete : null;
    const info = {
      number: bout?.arenaNumber, redLastName: red?.lastName, blueLastName: blue?.lastName,
      redCountry: red?.countryCode ?? undefined, blueCountry: blue?.countryCode ?? undefined,
      discipline: bout?.arenaDiscipline ?? this.event.discipline ?? undefined,
      weightClass: bout?.weightClass ?? undefined, stage: bout?.arenaStage ?? undefined,
    };
    this.previews.set(venue.id, { ...board, ...info, at, fightId });
    if (venue.scoreSource !== 'uww') return;
    if (!publishedAt) return fail('Сначала опубликуйте турнир');
    if (!bout || bout.venueId !== venue.id || !red || !blue) return fail('Сверьте пару и импортируйте расписание');
    const last = await this.lastPoint(venue.id);
    if (last && at < last.at) return fail('Запоздалый пакет');
    if (bout.endedAt) {
      // UWWTiming может уточнить способ победы вторым wmh. Суммы и уже
      // подтверждённый в Arena результат повторный пакет не меняет.
      if (!bout.arenaConfirmedAt && !bout.victoryMethod && board.victoryMethod &&
          board.winner && board.winner === bout.winner && last?.boutId === bout.id) {
        const final = { ...last, victoryMethod: board.victoryMethod };
        if (await this.save(bout, final, at, 'uwwTiming')) {
          await this.push({ ...final, at: Math.max(at, last.at + 1) });
        }
      }
      return;
    }
    if (!bout.startedAt) {
      const current = await this.tx.bout.findFirst({
        where: { eventId, venueId: venue.id, startedAt: { not: null }, endedAt: null }, select,
      });
      if (current) {
        if (!current.externalId?.startsWith(arenaPrefix(this.arenaEventId))) {
          return fail('Сначала завершите начатую вручную схватку');
        }
        await this.save(current, boardScore(current), at, 'change');
      }
    }
    await this.save(bout, board, at, 'uwwTiming');
    await this.push({
      ...pointBase(venue, Math.max(at, (last?.at ?? 0) + 1)),
      ...info, ...(board.winner ? stopped(board) : board), boutId: bout.id,
    }, corrected);
  }

  private async save(bout: Pair, board: BoardDto, at: number, source: 'arena' | 'uwwTiming' | 'change') {
    const { id: eventId, orgId } = this.event;
    const { redScore, blueScore, redWarnings, blueWarnings } = board;
    const end = source !== 'uwwTiming' || !!board.winner;
    let start = bout.startedAt;
    if (!start && !end) {
      // Загруженную пару уже показываем на видео. Для записи ждём запуска часов схватки.
      const { clock } = board;
      if (!clock?.running || board.break || board.overtime || (clock.mode === 'countdown' && !clock.remainingMs)) {
        return false;
      }
      start = new Date(at);
      if (!this.event.startedAt) {
        await this.lifecycle.startWithBout(this.tx, { eventId, orgId, startedAt: start });
        this.event.startedAt = start;
      }
    }
    const next: WrestlingScore = {
      redScore, blueScore, redWarnings, blueWarnings,
      leader: source === 'uwwTiming' ? board.advantage ?? null : bout.leader,
      winner: board.winner ?? null, victoryMethod: board.winner ? board.victoryMethod ?? null : null,
      startedAt: start, endedAt: end ? bout.endedAt ?? new Date(Math.max(at, start?.getTime() ?? 0)) : null,
    };
    const before = recordWrestlingScore(bout);
    const after = recordWrestlingScore(next);
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    const updated = await this.tx.bout.update({
      where: { id: bout.id, eventId, venueId: bout.venueId, scoreboardRevision: bout.scoreboardRevision },
      data: next, select: { scoreboardRevision: true },
    });
    const { clipSkipped } = await bindBoutRecording(this.tx, orgId, eventId, bout, next);
    await this.tx.boutScoreAction.create({
      data: {
        boutId: bout.id, source, kind: 'snapshot', revision: updated.scoreboardRevision,
        before, after: { ...after, clipSkipped }, createdAt: new Date(at),
      },
    });
    this.updates.set(bout.id, boutStatus(bout) === boutStatus(next) ? 'bout_score' : 'bout_status');
    return true;
  }
}
