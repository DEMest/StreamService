import type { ApiSchemas } from '@/lib/api';

const headers = [
  'Ковёр', 'Дата и время', 'Весовая категория',
  'Красный: фамилия', 'Красный: имя', 'Красный: школа', 'Красный: год рождения',
  'Синий: фамилия', 'Синий: имя', 'Синий: школа', 'Синий: год рождения',
];

export const boutTemplate = headers.join('\t');
const limit = 100;

export function parseBoutTable(text: string, venues: ApiSchemas['StudioTournamentVenueDto'][]): ApiSchemas['StudioBoutInputDto'][] {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  if (header !== boutTemplate) throw new Error('Вставьте таблицу с первой строкой из шаблона');
  const rows = lines.filter((line) => line.trim());
  if (!rows.length || rows.length > limit) throw new Error(`Добавьте от 1 до ${limit} строк со схватками`);
  const venueIds = new Map(venues.map(({ number, id }) => [String(number), id]));

  return lines.flatMap((line, index) => {
    if (!line.trim()) return [];
    function badRow(reason: string): never {
      throw new Error(`Строка ${index + 2}: ${reason}`);
    }
    const cells = line.split('\t').map((cell) => cell.trim());
    if (cells.length < 9 || cells.length > headers.length) badRow(`проверьте ${headers.length} столбцов по шаблону`);
    while (cells.length < headers.length) cells.push('');
    const [number, when, weight, redLast, redFirst, redSchool, redYear, blueLast, blueFirst, blueSchool, blueYear] = cells;
    const venueId = venueIds.get(number);
    if (!venueId) return badRow(`ковра «${number}» нет в турнире`);
    if (when && !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(when)) badRow('укажите дату и время в формате ГГГГ-ММ-ДД ЧЧ:ММ');
    if (!redLast || !redFirst || !blueLast || !blueFirst) badRow('укажите фамилию и имя обоих спортсменов');
    if ([redYear, blueYear].some((year) => year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100))) {
      badRow('укажите год рождения от 1900 до 2100 или оставьте поле пустым');
    }
    if ([weight, redLast, redFirst, redSchool, blueLast, blueFirst, blueSchool].some((cell) => cell.length > 100)) {
      badRow('каждая ячейка может содержать до 100 символов');
    }
    return [{
      venueId, localTime: when?.replace(' ', 'T') || null, weightClass: weight || null,
      red: { athlete: { lastName: redLast, firstName: redFirst, school: redSchool || null, birthYear: redYear ? Number(redYear) : null } },
      blue: { athlete: { lastName: blueLast, firstName: blueFirst, school: blueSchool || null, birthYear: blueYear ? Number(blueYear) : null } },
    }];
  });
}
