import { HttpStatus } from '@nestjs/common';
import type { Bout } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { boutStatus } from '../event/bout-status';
import type { SecretaryActionDto } from './secretary.dto';

export type WrestlingScore = Pick<Bout,
  'redScore' | 'blueScore' | 'leader' | 'winner' | 'redWarnings' | 'blueWarnings' |
  'victoryMethod' | 'startedAt' | 'endedAt'
>;
export const GRECO_POINTS = [1, 2, 4, 5];
export const TECHNICAL_DIFFERENCE = 8;

const corners = { red: 'Красный', blue: 'Синий' };
const reasons = {
  action: 'Приём', passivity: 'Пассивность соперника', sanction: 'Санкция', challenge: 'Проигранный спор',
};
const methods = {
  points: 'По баллам', technical: 'Техническое превосходство', fall: 'Туше',
  walkover: 'Неявка', warnings: 'Три предупреждения',
};
const fields = ['corner', 'points', 'reason', 'method', 'confirmThird', 'redScore', 'blueScore'] as const;

function invalid(message: string): never {
  throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_SCORE_ACTION', message);
}

function only(action: SecretaryActionDto, ...allowed: (typeof fields)[number][]) {
  if (fields.some(key => action[key] !== undefined && !allowed.includes(key))) {
    invalid('Для этого действия переданы лишние параметры.');
  }
}

function reasonText(reason: string | undefined) {
  if (typeof reason !== 'string' || !reason.trim()) invalid('Укажите основание решения.');
  return reason.trim();
}

function checkedScore(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 2147483647) invalid('Проверьте количество баллов.');
  return value;
}

// Сервис передаёт сюда строку Prisma со связями. В update должны попасть только поля счёта.
function snapshot(score: WrestlingScore): WrestlingScore {
  const { redScore, blueScore, leader, winner, redWarnings, blueWarnings, victoryMethod, startedAt, endedAt } = score;
  return { redScore, blueScore, leader, winner, redWarnings, blueWarnings, victoryMethod, startedAt, endedAt };
}

function leading({ redScore, blueScore }: WrestlingScore) {
  return redScore > blueScore ? 'red' : redScore < blueScore ? 'blue' : null;
}

function result(next: WrestlingScore, action: SecretaryActionDto, now: Date) {
  const { method, corner } = action;
  const correcting = action.kind === 'correct';
  const original = snapshot(next);
  if (correcting) {
    only(action, 'corner', 'method', 'redScore', 'blueScore', 'reason');
    if (!next.endedAt) invalid('Исправить можно только итог завершённой схватки.');
    next.redScore = checkedScore(action.redScore);
    next.blueScore = checkedScore(action.blueScore);
    if (original.redScore === next.redScore && original.blueScore === next.blueScore
      && original.winner === corner && original.victoryMethod === method) invalid('Итог не изменился.');
    next.leader = leading(next);
  } else {
    only(action, 'corner', 'method');
    if (next.endedAt) invalid('Схватка уже завершилась.');
    next.endedAt = new Date(Math.max(now.getTime(), next.startedAt?.getTime() ?? 0));
  }

  if (!next.startedAt && method !== 'walkover') invalid('До старта можно указать только неявку.');
  switch (method) {
    case 'walkover':
      if (next.startedAt || next.redScore || next.blueScore) invalid('Неявка допустима только до старта без баллов.');
      break;
    case 'points':
      if (!next.redScore && !next.blueScore) invalid('При счёте 0:0 нельзя победить по баллам.');
      // При исправлении равного счёта организатор выбирает лидера с основанием в той же команде.
      if (correcting && next.redScore === next.blueScore) next.leader = corner;
      if ((leading(next) ?? next.leader) !== corner) invalid('Победить по баллам может только выбранный лидер.');
      break;
    case 'technical':
      if (Math.abs(next.redScore - next.blueScore) < TECHNICAL_DIFFERENCE || leading(next) !== corner) {
        invalid('Для технического превосходства победитель должен опережать соперника минимум на 8 баллов.');
      }
      break;
    case 'warnings':
      if (!correcting || original.victoryMethod !== 'warnings' || original.winner !== corner
        || (corner === 'red' ? next.blueWarnings : next.redWarnings) !== 3) {
        invalid('Победа по предупреждениям фиксируется при третьем предупреждении сопернику.');
      }
      break;
    case 'fall':
      break;
    default:
      invalid('Укажите способ победы.');
  }
  next.winner = corner;
  next.victoryMethod = method;
  const label = `${methods[method]} · ${corners[corner]} · ${next.redScore}:${next.blueScore}`;
  return { next, label: correcting ? `Исправление итога · ${label} · ${reasonText(action.reason)}` : label };
}

export function nextWrestlingScore(
  current: WrestlingScore, action: SecretaryActionDto, undo?: WrestlingScore, now = new Date(),
): { next: WrestlingScore; label: string } {
  const { kind, corner, points, reason, confirmThird } = action;
  const status = boutStatus(current);
  if (kind === 'start') {
    only(action);
    if (status !== 'waiting') invalid('Схватка уже началась или завершилась.');
    return {
      next: {
        redScore: 0, blueScore: 0, redWarnings: 0, blueWarnings: 0,
        winner: null, leader: null, victoryMethod: null, startedAt: now, endedAt: null,
      },
      label: 'Начало схватки',
    };
  }
  if (kind === 'undo') {
    only(action);
    if (status !== 'live' || !undo || undo.endedAt || current.startedAt.getTime() !== undo.startedAt?.getTime()) {
      invalid('Нет действия, которое можно отменить в текущей схватке.');
    }
    return { next: snapshot(undo), label: 'Отмена последнего действия' };
  }
  if (corner !== 'red' && corner !== 'blue') invalid('Выберите красный или синий угол.');
  const next = snapshot(current);
  if (kind === 'finish' || kind === 'correct') return result(next, action, now);
  if (status !== 'live') invalid('Менять счёт можно только в текущей схватке.');
  const name = corners[corner];
  switch (kind) {
    case 'score': {
      only(action, 'corner', 'points', 'reason');
      if (points !== -1 && !GRECO_POINTS.includes(points)) invalid('Допустимые оценки — 1, 2, 4 и 5 баллов.');
      const basis = reasonText(reason);
      if (points > 0 && !Object.prototype.hasOwnProperty.call(reasons, basis)) invalid('Выберите основание баллов.');
      const key = corner === 'red' ? 'redScore' : 'blueScore';
      next[key] = checkedScore(next[key] + points);
      next.leader = leading(next);
      const label = points === -1 ? `−1 · ${basis}` : `+${points} · ${reasons[basis]}`;
      return { next, label: `${name} ${label}` };
    }
    case 'leader':
      only(action, 'corner', 'reason');
      if (!next.redScore || leading(next)) invalid('Лидера выбирают при равном положительном счёте.');
      if (next.leader === corner) invalid('Этот угол уже выбран лидером.');
      next.leader = corner;
      return { next, label: `Преимущество · ${name} · ${reasonText(reason)}` };
    case 'warning': {
      only(action, 'corner', 'points', 'confirmThird');
      const award = points === undefined ? 0 : points;
      if (![0, 1, 2].includes(award)) invalid('С предупреждением можно дать сопернику 1 или 2 балла.');
      const count = ++next[corner === 'red' ? 'redWarnings' : 'blueWarnings'];
      if (count > 3 || (count === 3 ? confirmThird !== true : confirmThird !== undefined)) {
        invalid('Подтвердите победу соперника при третьем предупреждении.');
      }
      const opponent = corner === 'red' ? 'blue' : 'red';
      const key = opponent === 'red' ? 'redScore' : 'blueScore';
      next[key] = checkedScore(next[key] + award);
      next.leader = leading(next);
      let label = `${name} · Предупреждение № ${count}`;
      if (award) label += ` · ${corners[opponent]} +${award}`;
      if (count === 3) {
        next.winner = opponent;
        next.victoryMethod = 'warnings';
        next.endedAt = new Date(Math.max(now.getTime(), next.startedAt.getTime()));
        label += ` · Победитель — ${corners[opponent]}`;
      }
      return { next, label };
    }
    default:
      invalid('Неизвестное действие.');
  }
}
