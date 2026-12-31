import { ApiException } from '../common/api/api-error';
import type { SecretaryActionDto } from './secretary.dto';
import { GRECO_POINTS, nextWrestlingScore, TECHNICAL_DIFFERENCE, type WrestlingScore } from './wrestling-score';

type Decision = Omit<SecretaryActionDto, 'commandId' | 'revision' | 'assignmentVersion'>;
const start = new Date('2026-12-01T10:00:00Z');
const now = new Date('2026-12-01T10:03:00Z');
const waiting: WrestlingScore = {
  redScore: 0, blueScore: 0, redWarnings: 0, blueWarnings: 0,
  leader: null, winner: null, victoryMethod: null, startedAt: null, endedAt: null,
};
const live = { ...waiting, startedAt: start };
const finish = { kind: 'finish', corner: 'red', method: 'points' } as const;
const score = { kind: 'score', corner: 'red', points: 1, reason: 'action' } as const;
const warning = { kind: 'warning', corner: 'red' } as const;
const leader = { kind: 'leader', corner: 'blue', reason: 'Последняя техническая оценка' } as const;

function apply(current: WrestlingScore, decision: Decision, undo?: WrestlingScore) {
  return nextWrestlingScore(current, {
    commandId: 'c5089a31-8356-4535-9d0b-a54bde7f080c', revision: 1, assignmentVersion: 0, ...decision,
  }, undo, now);
}

function invalid(current: WrestlingScore, decision: Decision, undo?: WrestlingScore) {
  expect(() => apply(current, decision, undo)).toThrow(expect.objectContaining({
    constructor: ApiException,
    response: expect.objectContaining({ statusCode: 400, code: 'INVALID_SCORE_ACTION' }),
  }));
}

describe('Греко-римская борьба', () => {
  it('начинает ожидающую пару с чистого листа и сохраняет только поля счёта', () => {
    const row = { ...waiting, id: 'bout', redScore: 4, leader: 'red', blueWarnings: 2 };
    expect(apply(row, { kind: 'start' }).next).toEqual({ ...waiting, startedAt: now });
    expect(row.redScore).toBe(4);
    for (const action of [score, warning, leader, finish, { kind: 'undo' } as const]) invalid(waiting, action);
    invalid(live, { kind: 'start' });
  });

  it('даёт ровно одну оценку за приём и не принимает произвольные числа и основания', () => {
    expect(GRECO_POINTS).toEqual([1, 2, 4, 5]);
    for (const points of GRECO_POINTS) {
      const { next, label } = apply(live, { ...score, points });
      expect(next).toEqual({ ...live, redScore: points, leader: 'red' });
      expect(label).toContain('+' + points);
      expect(label).toContain('Приём');
    }
    for (const points of [-2, -1, 0, 1.5, 3, 6, undefined]) invalid(live, { ...score, points });
    for (const reason of [undefined, 'прочее', 'constructor']) invalid(live, { ...score, reason });
    invalid({ ...live, redScore: 2147483647 }, score);
    invalid(live, { ...score, corner: undefined });
    invalid(live, { ...score, redScore: 9 });
    invalid(live, { ...warning, method: 'points' });
    invalid(waiting, { kind: 'start', confirmThird: false });
  });

  it('снимает один балл с причиной и отменяет +4 сразу, без переноса чужих полей или смены границ', () => {
    const current = apply(live, { ...score, points: 4 }).next;
    const undo = { ...live, scoreActions: [], eventId: 'event' };
    expect(apply(current, { kind: 'undo' }, undo).next).toEqual(live);
    invalid(current, { kind: 'undo' });
    invalid(current, { kind: 'undo' }, waiting);
    invalid(current, { kind: 'undo' }, { ...live, startedAt: now });
    invalid(current, { ...score, points: -1, reason: ' ' });
    const deduction = apply(current, { ...score, points: -1, reason: ' Ошибка ввода ' });
    expect(deduction.next.redScore).toBe(3);
    expect(deduction.label).toContain('Ошибка ввода');
    expect(apply(current, { ...score, reason: 'challenge' }).label).toContain('Проигранный спор');
    expect(apply(current, { ...score, reason: 'sanction' }).label).toContain('Санкция');
  });

  it('при 1:1 фиксирует решение судей в обоих примерах, сбрасывает ручное преимущество', () => {
    const first = apply(live, { ...score, reason: 'passivity' }).next;
    invalid(first, leader);
    invalid(live, leader);
    invalid(live, finish);
    for (const reason of ['passivity', 'action']) {
      const tied = apply(first, { ...score, reason, corner: 'blue' }).next;
      expect(tied).toMatchObject({ redScore: 1, blueScore: 1, leader: null });
      invalid(tied, finish);
      invalid(tied, { ...leader, reason: ' ' });
      const corner = reason === 'passivity' ? 'red' : 'blue';
      const basis = reason === 'passivity' ? 'Первым получил балл' : leader.reason;
      const { next, label } = apply(tied, { ...leader, corner, reason: basis });
      expect(label).toContain(basis);
      expect(next.leader).toBe(corner);
      invalid(next, { ...leader, corner });
      invalid(next, { ...finish, corner: corner === 'red' ? 'blue' : 'red' });
      expect(apply(next, { ...finish, corner }).next).toMatchObject({ winner: corner, endedAt: now });
      expect(apply(next, warning).next).toEqual({ ...tied, redWarnings: 1 });
      expect(apply(next, score).next.leader).toBe('red');
    }
  });

  it('начисляет баллы сопернику и отменяет их вместе с предупреждением', () => {
    const current = { ...live, redScore: 1, leader: 'red' };
    const { next, label } = apply(current, { ...warning, points: 2 });
    expect(next).toEqual({ ...current, blueScore: 2, leader: 'blue', redWarnings: 1 });
    expect(label).toContain('+2');
    expect(apply(next, { kind: 'undo' }, current).next).toEqual(current);
    invalid(current, { ...warning, points: 3 });
    invalid(current, { ...warning, confirmThird: true });
    invalid({ ...current, blueScore: 2147483647 }, { ...warning, points: 1 });
  });

  it('только с подтверждением третьего предупреждения сразу завершает в пользу соперника', () => {
    const current = { ...live, blueScore: 6, leader: 'blue', blueWarnings: 2 };
    const third = { ...warning, corner: 'blue', points: 1 } as const;
    invalid(current, third);
    invalid(current, { ...third, confirmThird: false });
    invalid(current, { ...finish, method: 'warnings' });
    const { next } = apply(current, { ...third, confirmThird: true });
    expect(next).toEqual({
      ...current, redScore: 1, blueWarnings: 3, winner: 'red', victoryMethod: 'warnings', endedAt: now,
    });
    expect(current.blueWarnings).toBe(2);
    invalid(next, { kind: 'undo' }, current);
    invalid(next, warning);
  });

  it('при разнице 8 ждёт решения и допускает туше отстающего с сохранением счёта', () => {
    expect(TECHNICAL_DIFFERENCE).toBe(8);
    const seven = { ...live, redScore: 2, blueScore: 9, leader: 'blue' };
    const technical = { ...finish, method: 'technical', corner: 'blue' } as const;
    invalid(seven, technical);
    invalid(seven, finish);
    const eight = apply(seven, { ...score, corner: 'blue' }).next;
    expect(eight.endedAt).toBeNull();
    invalid(eight, { ...technical, corner: 'red' });
    expect(apply(eight, technical).next).toEqual({ ...eight, endedAt: now, winner: 'blue', victoryMethod: 'technical' });
    const fall = apply(eight, { ...finish, method: 'fall' }).next;
    expect(fall).toEqual({ ...eight, endedAt: now, winner: 'red', victoryMethod: 'fall' });
    for (const action of [score, warning, finish, leader, { kind: 'start' } as const]) invalid(fall, action);
  });

  it('неявка и смена победителя при неявке не создают старт или выдуманный счёт', () => {
    const walkover = { ...finish, method: 'walkover' } as const;
    invalid(live, walkover);
    const result = apply(waiting, walkover).next;
    expect(result).toEqual({ ...waiting, endedAt: now, winner: 'red', victoryMethod: 'walkover' });
    const change = {
      kind: 'correct', corner: 'blue', method: 'walkover', reason: 'Ошибка', redScore: 0, blueScore: 0,
    } as const;
    expect(apply(result, change).next).toEqual({ ...result, winner: 'blue' });
    invalid(result, { ...change, method: 'fall' });
    invalid(result, { ...change, blueScore: 2 });
  });

  it('проверяет исправление итога, не трогает время и предупреждения', () => {
    const result = {
      ...live, redScore: 5, blueScore: 2, redWarnings: 2, winner: 'red', leader: 'red',
      victoryMethod: 'points', endedAt: new Date(start.getTime() + 1_000),
    };
    const change = {
      kind: 'correct', corner: 'blue', method: 'points', reason: 'Решение судей', redScore: 2, blueScore: 2,
    } as const;
    const { next, label } = apply(result, change);
    expect(next).toEqual({ ...result, redScore: 2, leader: 'blue', winner: 'blue' });
    expect(label).toContain(change.reason);
    invalid(next, change);
    invalid(live, change);
    invalid(result, { ...change, reason: ' ' });
    invalid(result, { ...change, redScore: 4 });
    invalid(result, { ...change, redScore: -1 });
    invalid(result, { ...change, blueScore: undefined });
    invalid(result, { ...change, method: 'walkover' });
    invalid(result, { ...change, method: 'technical' });
    invalid(result, { ...change, method: 'warnings' });
  });
});
