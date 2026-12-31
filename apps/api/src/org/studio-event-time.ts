import { BadRequestException } from '@nestjs/common';

export function calendarDate(value: string): Date {
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.valueOf()) || value.startsWith('0000-') || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Укажите существующую календарную дату');
  }
  return date;
}

export function validateEventTimeZone(timeZone: string): void {
  if (!/^(?:UTC|[A-Za-z_]+\/[A-Za-z_+\d/-]+)$/.test(timeZone)) {
    throw new BadRequestException('Укажите часовой пояс места проведения в формате IANA');
  }
  eventTimeFormatter(timeZone);
}

export function eventTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    throw new BadRequestException('Укажите часовой пояс места проведения в формате IANA');
  }
}

export function toLocalTime(date: Date, formatter: Intl.DateTimeFormat): string {
  return formatter.format(date).replace(' ', 'T');
}

export function fromLocalTime(value: string, formatter: Intl.DateTimeFormat): Date {
  calendarDate(value.slice(0, 10));
  const wallTime = new Date(value + ':00Z');
  if (Number.isNaN(wallTime.valueOf()) || wallTime.toISOString().slice(0, 16) !== value) {
    throw new BadRequestException('Укажите корректные дату и время схватки');
  }

  // Два соседних дня дают оба смещения у перехода на летнее время.
  // При повторяющемся времени используется первое вхождение.
  for (const days of [-1, 1]) {
    const probe = new Date(wallTime.getTime() + days * 86_400_000);
    const offset = Date.parse(toLocalTime(probe, formatter) + ':00Z') - probe.getTime();
    const candidate = new Date(wallTime.getTime() - offset);
    if (toLocalTime(candidate, formatter) === value) return candidate;
  }
  throw new BadRequestException('Такого местного времени нет из-за перевода часов');
}
