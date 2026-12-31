import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { assistantContext } from '../org/studio-draft';
import { eventTimeFormatter, fromLocalTime } from '../org/studio-event-time';
import { athleteData, boutSequence, saveStudioAthlete } from '../org/studio-schedule';

const name = z.string().trim().min(1).max(100).regex(/^\p{L}[\p{L}\p{M} .’'-]*$/u);
const label = z.string().trim().max(100).regex(/^(?:№? *\d+|\p{L}[\p{L}\p{M}’'-]*)$/u);
const corner = z.union([
  label,
  z.strictObject({ lastName: name, firstName: name }),
]);
export const boutPlanSchema = z.strictObject({
  first: z.boolean().optional(),
  bouts: z.array(z.strictObject({
    venueNumber: z.int().positive().max(2147483647),
    blue: corner,
    red: corner,
    localTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
    weightClass: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f<>@]+$/u).optional(),
  })).min(1).max(16),
});

export type BoutPlan = z.infer<typeof boutPlanSchema>;
type Draft = NonNullable<Awaited<ReturnType<typeof assistantContext>>>;
type Corner = z.infer<typeof corner>;
const pendingSchema = z.strictObject({ revision: z.string(), plan: boutPlanSchema });
export type PendingBouts = z.infer<typeof pendingSchema>;

// Подтвердить можно только последнее предложение сервера. Текст реплики не является командой MCP.
export function pendingBouts(messages: Prisma.JsonValue): PendingBouts | undefined {
  const last = Array.isArray(messages) && messages.at(-1);
  if (!last || typeof last !== 'object' || Array.isArray(last) || last.role !== 'assistant') return;
  return pendingSchema.safeParse(last.pendingBouts).data;
}

// Одна строка на ковёр с явным порядком углов однозначна. Такие списки
// можно передать в тот же MCP-инструмент без запроса к внешней модели.
export function listedBouts(prompt: string, venueNumbers: number[]): BoutPlan | undefined {
  const rows: string[][] = [];
  const notes: string[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const pair = line.trim().split(/\s+[-–—]\s+/u);
    if (pair.length === 2 && pair.every(s => label.safeParse(s).success)) rows.push(pair);
    else notes.push(line);
  }
  if (!rows.length || rows.length !== venueNumbers.length || rows.length > 16) return;
  const header = notes.join(' ').toLowerCase().replace(/\s+/gu, ' ');
  const colors = header.match(/слева (синий|красный),? справа (синий|красный)/u);
  if (!colors || colors[1] === colors[2] || !/добав(ь|ить|ьте)/u.test(header) || !/схват|пар[ыу]/u.test(header)) return;
  const rest = header.replace(colors[0], '').replace(/на (\d+) коврах/u, (s, n) => +n === rows.length ? '' : s);
  if (/\d|(?:^| )не |слева|справа|кг|категори|врем[яе]/u.test(rest)) return;
  const blueLeft = colors[1] === 'синий';
  return {
    first: /первы[емх]/u.test(header),
    bouts: rows.map(([left, right], i) => ({
      venueNumber: venueNumbers[i], blue: blueLeft ? left : right, red: blueLeft ? right : left,
    })),
  };
}

function revision(draft: Draft) {
  return createHash('sha256').update(draft.revision).digest('hex');
}

function display(value: Corner) {
  return typeof value === 'string' ? value : value.lastName + ' ' + value.firstName;
}

function identity(value: Corner) {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/ё/g, 'е').replace(/^№ */, '')
    : athleteData(value).identityKey;
}

function words(text: string) {
  return text.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{M}\d]+/gu) ?? [];
}

export function previewBouts(
  draft: Draft, plan: BoutPlan, requests: string[],
): { content: string; pending?: PendingBouts } {
  const lines: string[] = [];
  const first = new Set<number>();
  const supplied = new Set(words(requests.join(' ')));
  let temporary = false;
  for (const { venueNumber, red, blue, localTime, weightClass } of plan.bouts) {
    const venue = draft.event.venues.find(v => v.number === venueNumber);
    if (!venue) return { content: 'В этом черновике нет ковра ' + venueNumber + '. На какой ковёр поставить пару?' };
    if (plan.first && (venue._count.bouts || first.has(venueNumber))) {
      return { content: 'На ковре ' + venueNumber + ' уже есть первая пара. Укажите другой ковёр или попросите добавить в конец очереди.' };
    }
    first.add(venueNumber);
    if (identity(red) === identity(blue) || [red, blue].some(c => words(display(c)).some(word => !supplied.has(word)))) {
      return { content: 'Уточните пару на ковре ' + venueNumber + '. Кто в синем и красном углах?' };
    }
    if (localTime) {
      if (!draft.event.timeZone) return { content: 'Сначала укажите часовой пояс турнира. В каком поясе пройдут схватки?' };
      // До подтверждения отсекаем несуществующие даты и пропущенный при переводе часов интервал.
      try {
        fromLocalTime(localTime, eventTimeFormatter(draft.event.timeZone));
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        return { content: 'Уточните дату и время схватки на ковре ' + venueNumber + ' в поясе ' + draft.event.timeZone + '.' };
      }
    }
    if (typeof blue === 'string' || typeof red === 'string') temporary = true;
    lines.push([
      'Ковёр ' + venueNumber, 'синий ' + display(blue), 'красный ' + display(red),
      localTime && localTime.replace('T', ' ') + ' ' + draft.event.timeZone, weightClass,
    ].filter(Boolean).join(' · '));
  }
  return {
    content: [
      plan.first ? 'Первые схватки на коврах' : 'Добавлю в конец очереди на каждом ковре',
      lines.join('\n'),
      temporary && 'Фамилии без имён и номера сохраню как временные подписи. До публикации нужно указать фамилии и имена.',
      'Всё верно? Можно прислать уточнения или подтвердить список.',
    ].filter(Boolean).join('\n\n'),
    pending: { revision: revision(draft), plan },
  };
}

export async function confirmBouts(
  tx: Prisma.TransactionClient, orgId: string, draft: Draft, pending: PendingBouts,
) {
  if (pending.revision !== revision(draft)) {
    return { updated: false, content: 'Черновик изменился. Пришлите список ещё раз, чтобы сверить ковры и порядок.' };
  }
  const { event } = draft;
  const next = await boutSequence(tx, event.id);
  const rows: Prisma.BoutCreateManyInput[] = [];
  for (const { venueNumber, red, blue, localTime, weightClass } of pending.plan.bouts) {
    const { id: venueId } = event.venues.find(v => v.number === venueNumber);
    rows.push({
      eventId: event.id, venueId, sequence: next(venueId), weightClass,
      scheduledAt: localTime ? fromLocalTime(localTime, eventTimeFormatter(event.timeZone)) : null,
      ...(typeof red === 'string' ? { redLabel: red } : { redAthleteId: await saveStudioAthlete(tx, orgId, red) }),
      ...(typeof blue === 'string' ? { blueLabel: blue } : { blueAthleteId: await saveStudioAthlete(tx, orgId, blue) }),
    });
  }
  const { count } = await tx.bout.createMany({ data: rows });
  return { updated: true, content: 'В расписание черновика добавлено схваток — ' + count + '.' };
}
