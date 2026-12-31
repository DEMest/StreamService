import { arrange, formats } from './banner';
import { styles, validDay } from './design';

it('укладывает полное название в макет и не обрезает длинное слово', () => {
  for (const title of [
    ...styles.map((template) => template.title),
    'Открытый турнир по вольной борьбе среди юниоров в честь открытия сезона',
    'Я'.repeat(160),
  ]) {
    const lines = arrange(title);
    expect(lines.length).toBeLessThanOrEqual(6);
    expect(lines.join('').replaceAll(' ', '')).toBe(title.toUpperCase().replaceAll(' ', ''));
    expect(lines.every(Boolean)).toBe(true);
  }
});

it('создаёт обложку в формате Студии и проверяет календарные даты', () => {
  expect(formats.poster).toMatchObject({ width: 720, height: 960 });
  expect(validDay('2027-02-29')).toBe(false);
  expect(validDay('2028-02-29')).toBe(true);
});
