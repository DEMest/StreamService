import type { Prisma } from '@prisma/client';
import { boutStatus } from '../event/bout-status';
import { scoreboardBoutSelect, toScoreboardBout } from '../event/scoreboard.service';
import type { SecretaryBoutDto } from './secretary.dto';
import type { WrestlingScore } from './wrestling-score';

export const studioBoutSelect = {
  ...scoreboardBoutSelect,
  sequence: true,
  weightClass: true,
  scoreActions: {
    where: { kind: { notIn: ['undo', 'participants'] }, undoneBy: null },
    orderBy: { revision: 'desc' },
    take: 1,
    select: { id: true, kind: true, label: true, before: true, after: true },
  },
} satisfies Prisma.BoutSelect;

export type StudioBout = Prisma.BoutGetPayload<{ select: typeof studioBoutSelect }>;
export type ScoreState = Pick<WrestlingScore, 'redScore' | 'blueScore' | 'startedAt' | 'endedAt'>;

export function recordScore({ redScore, blueScore, startedAt, endedAt }: ScoreState) {
  return { redScore, blueScore, startedAt: startedAt?.toISOString() ?? null, endedAt: endedAt?.toISOString() ?? null };
}

export function recordWrestlingScore(score: WrestlingScore) {
  const { redWarnings, blueWarnings, leader, winner, victoryMethod } = score;
  return { ...recordScore(score), redWarnings, blueWarnings, leader, winner, victoryMethod };
}

export type RecordedScore = ReturnType<typeof recordScore>;
type RecordedWrestlingScore = ReturnType<typeof recordWrestlingScore>;

export function restoreScore({ redScore, blueScore, startedAt, endedAt }: RecordedScore): ScoreState {
  return {
    redScore, blueScore,
    startedAt: startedAt ? new Date(startedAt) : null,
    endedAt: endedAt ? new Date(endedAt) : null,
  };
}

export function restoreWrestlingScore(value: Prisma.JsonValue): WrestlingScore {
  const score = value as RecordedWrestlingScore;
  const { redWarnings, blueWarnings, leader, winner, victoryMethod } = score;
  return { ...restoreScore(score), redWarnings, blueWarnings, leader, winner, victoryMethod };
}

export function undoCandidate(bout: StudioBout) {
  const action = bout.scoreActions[0];
  if (!action || action.kind === 'snapshot') return;
  // Старые действия Студии содержат только баллы и время. Внешнее изменение
  // любого сохранённого поля делает откат по старому снимку недопустимым.
  const after = action.after as RecordedWrestlingScore;
  const current = 'redWarnings' in after ? recordWrestlingScore(bout) : recordScore(bout);
  return Object.entries(current).every(([key, value]) => value === after[key]) ? action : undefined;
}

export function wrestlingUndo(bout: StudioBout) {
  if (boutStatus(bout) !== 'live') return;
  const action = undoCandidate(bout);
  if (action?.label && ['score', 'penalty', 'adjustment', 'warning', 'leader'].includes(action.kind)) return action;
}

export function toSecretaryBout(bout: StudioBout, orgId: string): SecretaryBoutDto {
  const undo = wrestlingUndo(bout);
  return {
    ...toScoreboardBout(bout, orgId), sequence: bout.sequence, weightClass: bout.weightClass,
    ...(bout.quickStart && { quickStart: true }),
    canUndo: !!undo, undoLabel: undo?.label ?? null,
  };
}
