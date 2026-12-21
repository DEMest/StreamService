import { tournamentDates } from './tournament';

const day = { startsOn: '2026-12-14', endsOn: '2026-12-14', timeZone: 'Asia/Novosibirsk' };

it('не подменяет неизвестный день датой создания и показывает местное время без пересчёта', () => {
  expect(tournamentDates({ ...day, datesPending: true })).toBe('Дата уточняется');
  expect(tournamentDates({ ...day, datesPending: true, plannedEndTime: '18:00' })).toBe('до 18:00 · Asia/Novosibirsk');
  expect(tournamentDates({ ...day, plannedStartTime: '14:00', plannedEndTime: '18:00' }))
    .toBe('14 декабря 2026 г. · 14:00–18:00 · Asia/Novosibirsk');
  expect(tournamentDates({ ...day, endsOn: '2026-12-15' })).toBe('14–15 декабря 2026 г.');
});
