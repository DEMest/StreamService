import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Event, Prisma } from '@prisma/client';
import type { AssistantMessage, DraftChanges } from './studio-assistant.mcp';
import type { StudioEventInputDto } from './studio-event.dto';
import { calendarDate, eventTimeFormatter, toLocalTime, validateEventTimeZone } from './studio-event-time';

const draftSelect = {
  id: true, publishedAt: true, startedAt: true, endedAt: true, title: true, sport: true, level: true,
  city: true, address: true, lat: true, lng: true, regionCode: true, timeZone: true,
  startsOn: true, endsOn: true, plannedStartTime: true, plannedEndTime: true,
  venues: {
    select: { id: true, number: true, _count: { select: { bouts: true } } },
    orderBy: { number: 'asc' },
  },
  draftChat: { select: { messages: true, version: true } },
} as const satisfies Prisma.EventSelect;

type Draft = Prisma.EventGetPayload<{ select: typeof draftSelect }>;

// У PATCH пропущенное поле сохраняется, явный null снимает значение.
// Эти правила одинаковы для ручного редактора и инструмента MCP.
export function eventData(input: StudioEventInputDto, event?: Event | Draft) {
  function text(value?: string | null, previous?: string | null) {
    return value === undefined ? previous ?? null : value?.trim() || null;
  }
  const title = text(input.title, event?.title) ?? '';
  if (event?.publishedAt && !title) throw new ConflictException('У опубликованного турнира должно быть название');
  const startsOn = input.startsOn === undefined ? event?.startsOn ?? null : input.startsOn && calendarDate(input.startsOn);
  const endsOn = input.endsOn === undefined
    ? (input.startsOn === undefined ? event?.endsOn ?? null : null)
    : input.endsOn && calendarDate(input.endsOn);
  if (endsOn && !startsOn) throw new BadRequestException('Укажите первый день турнира');
  if (endsOn && endsOn < startsOn) throw new BadRequestException('Дата окончания раньше даты начала');
  const plannedStartTime = text(input.plannedStartTime, event?.plannedStartTime);
  const plannedEndTime = text(input.plannedEndTime, event?.plannedEndTime);
  const timeZone = text(input.timeZone, event?.timeZone);
  if (timeZone) validateEventTimeZone(timeZone);
  if ((plannedStartTime || plannedEndTime) && !timeZone) {
    throw new BadRequestException('Для времени турнира укажите часовой пояс');
  }
  if ((!endsOn || +startsOn === +endsOn) && plannedStartTime && plannedEndTime && plannedEndTime < plannedStartTime) {
    throw new BadRequestException('Окончание раньше начала. Для ночного турнира укажите следующий день.');
  }

  const city = text(input.city, event?.city);
  const address = text(input.address, event?.address);
  const samePlace = city === event?.city && address === event?.address;
  const keepPoint = samePlace && input.lat === undefined && input.lng === undefined;
  const lat = keepPoint ? event?.lat ?? null : input.lat ?? null;
  const lng = keepPoint ? event?.lng ?? null : input.lng ?? null;
  if ((lat == null) !== (lng == null)) throw new BadRequestException('Укажите обе координаты или оставьте обе пустыми');
  return {
    title, sport: text(input.sport, event?.sport) ?? '', level: text(input.level, event?.level) ?? '',
    startsOn, endsOn, plannedStartTime, plannedEndTime, timeZone, city, address, lat, lng,
    ...(input.discipline !== undefined && { discipline: text(input.discipline) }),
    ...(input.ageGroup !== undefined && { ageGroup: text(input.ageGroup) }),
    regionCode: text(input.regionCode, city === event?.city ? event?.regionCode : null),
  };
}

// Двенадцать последних пар вопрос/ответ и актуальные поля турнира составляют контекст.
const CHAT_MESSAGES = 24;

export function appendTurn(history: AssistantMessage[], prompt: string, content: string): AssistantMessage[] {
  return history.concat({ role: 'user', content: prompt }, { role: 'assistant', content }).slice(-CHAT_MESSAGES);
}

export function assistantMessages(messages: Prisma.JsonValue): AssistantMessage[] {
  return Array.isArray(messages) ? messages.flatMap((message): AssistantMessage[] =>
    message && typeof message === 'object' && !Array.isArray(message)
      && (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string'
      ? [{ role: message.role, content: message.content }] : []) : [];
}

export async function assistantContext(
  db: Prisma.TransactionClient, orgId: string, eventId?: string, expectedRevision?: string, executorId?: string,
) {
  if (!eventId) return null;
  const event = await db.event.findUnique({
    where: {
      id: eventId, orgId, org: { isActive: true },
      ...(executorId && { executors: { some: { executorId, canUseAssistant: true } } }),
    },
    select: { ...draftSelect, draftChat: !executorId && draftSelect.draftChat },
  });
  if (!event) throw new NotFoundException('Турнир не найден');
  if (event.publishedAt || event.startedAt || event.endedAt) {
    throw new ConflictException('Помощник работает только с черновиками до публикации');
  }
  // Передаём афишу, номера ковров и длину очередей. Состав из базы и идентификаторы остаются в API.
  const { title, sport, level, city, address, startsOn, endsOn, plannedStartTime, plannedEndTime, timeZone } = event;
  const summary = JSON.stringify({
    title, sport, level, city, address, plannedStartTime, plannedEndTime, timeZone,
    startsOn: startsOn?.toISOString().slice(0, 10), endsOn: endsOn?.toISOString().slice(0, 10),
    venueCount: event.venues.length,
    venues: event.venues.map(({ number, _count }) => ({ number, bouts: _count.bouts })),
  });
  const revision = JSON.stringify([event.id, summary, event.draftChat?.version, event.lat, event.lng, event.regionCode, event.venues]);
  if (expectedRevision !== undefined && revision !== expectedRevision) {
    throw new ConflictException('Турнир изменился во время ответа. Обновите страницу и повторите запрос.');
  }
  return { event, summary, history: assistantMessages(event.draftChat?.messages), revision };
}

export function assistantInput(
  prompt: string, timeZone: string | undefined, history: AssistantMessage[],
  draft: Awaited<ReturnType<typeof assistantContext>> | null,
) {
  if (timeZone) validateEventTimeZone(timeZone);
  const zone = draft?.event.timeZone || timeZone || 'UTC';
  return {
    key: process.env.DEEPSEEK_API_KEY.trim(), mode: draft ? 'update' : 'create',
    prompt: prompt.trim(), today: toLocalTime(new Date(), eventTimeFormatter(zone)).slice(0, 10),
    timeZone: zone, history, summary: draft?.summary,
  } as const;
}

export function draftChanges(changes: DraftChanges, question?: string, timeZone?: string, event?: Draft) {
  const { venueCount, ...fields } = changes;
  if ((fields.plannedStartTime || fields.plannedEndTime) && !fields.timeZone && !event?.timeZone) {
    if (timeZone) {
      fields.timeZone = timeZone;
    } else {
      delete fields.plannedStartTime;
      delete fields.plannedEndTime;
      question = 'В каком часовом поясе указано время турнира?';
    }
  }
  const data = eventData(fields, event);
  const venues = newVenues(venueCount, event?.venues ?? []);
  return {
    data, venues, questionOnly: !!question && !venueCount && !Object.keys(fields).length,
    content: assistantReply({ ...fields, venueCount }, question, venues.length, data.timeZone),
  };
}

export async function saveDraft(
  tx: Prisma.TransactionClient, orgId: string, eventId: string | undefined,
  { data, venues }: ReturnType<typeof draftChanges>,
) {
  const select = { id: true, title: true } as const;
  const saved = eventId
    ? await tx.event.update({
      where: { id: eventId, orgId, publishedAt: null, startedAt: null, endedAt: null }, data, select,
    })
    : await tx.event.create({ data: { ...data, orgId }, select });
  if (venues.length) await tx.venue.createMany({ data: venues.map(number => ({ eventId: saved.id, number })) });
  return saved;
}

export function newVenues(count: number | undefined, venues: { number: number }[]): number[] {
  if (count === undefined) return [];
  if (count < venues.length) {
    throw new ConflictException('Помощник не удаляет ковры. Уберите лишние вручную в разделе «Ковры».');
  }
  const taken = new Set(venues.map(v => v.number));
  const result: number[] = [];
  for (let number = 1; result.length < count - venues.length; number++) {
    if (!taken.has(number)) result.push(number);
  }
  return result;
}

export function assistantReply(changes: DraftChanges, question: string | undefined, added: number, zone: string | null) {
  const { title, sport, level, city, address, startsOn, endsOn, plannedStartTime, plannedEndTime } = changes;
  const levels = { local: 'местный', regional: 'региональный', international: 'международный' };
  const displayDay = (day: string) => day.split('-').reverse().join('.');
  const calendar = startsOn && [displayDay(startsOn), endsOn && endsOn !== startsOn && displayDay(endsOn)]
    .filter(Boolean).join('–');
  const times = plannedStartTime && plannedEndTime ? `${plannedStartTime}–${plannedEndTime}`
    : plannedStartTime ? `с ${plannedStartTime}` : plannedEndTime && `до ${plannedEndTime}`;
  const summary = [
    title && `«${title}»`, sport, level && levels[level], city, address, calendar, times,
    (times || changes.timeZone) && zone,
  ].filter(Boolean).join(' · ');
  return [
    summary && `Сохранено в черновике\n${summary}`,
    changes.venueCount && (added ? `Добавлено ковров без видео — ${added}.` : 'Все указанные ковры уже есть.'),
    question,
  ].filter(Boolean).join('\n');
}
