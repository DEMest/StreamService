import type { Event } from '@prisma/client';

export const calendarSelect = {
  startsOn: true, endsOn: true, createdAt: true, plannedStartTime: true, plannedEndTime: true, timeZone: true,
} as const;

/** В v1 обе даты обязательны. До выбора дня старые клиенты получают день создания,
 * а новые отличают его от даты на афише по datesPending. В БД подстановки нет. */
export function eventCalendar(event: Pick<Event, keyof typeof calendarSelect>) {
  const { startsOn, endsOn, createdAt, plannedStartTime, plannedEndTime, timeZone } = event;
  const start = startsOn ?? createdAt;
  return {
    ...(!startsOn && { datesPending: true }),
    startsOn: start.toISOString().slice(0, 10),
    endsOn: (endsOn ?? start).toISOString().slice(0, 10),
    ...(plannedStartTime && { plannedStartTime }),
    ...(plannedEndTime && { plannedEndTime }),
    timeZone,
  };
}
