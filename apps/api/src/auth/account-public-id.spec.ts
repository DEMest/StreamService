import { generateAccountPublicId, normalizeAccountPublicId } from './account-public-id';

const createdAt = new Date('2027-01-01T01:00:00+03:00');

describe('Публичный ID аккаунта', () => {
  it.each([
    ['643', '643112648271930'],
    ['051', '051112648271931'],
    ['000', '000112648271939'],
  ])('сохраняет код %s и берёт год создания по UTC', (country, expected) => {
    const id = generateAccountPublicId(country, createdAt, 4827193);
    expect(id).toBe(expected);
    expect(normalizeAccountPublicId(id)).toBe(expected);
    expect(normalizeAccountPublicId(id.match(/.{3}/g)!.join(' '))).toBe(expected);
  });

  it('поддерживает границы года и случайной части, включая ведущие нули', () => {
    expect(generateAccountPublicId('000', new Date('2000-01-01T00:00:00Z'), 0)).toBe('000110000000007');
    expect(generateAccountPublicId('004', new Date('2099-12-31T23:59:59Z'), 9999999)).toBe('004119999999993');
  });

  it('генерирует семь цифр и контрольную цифру, когда случайная часть не задана', () => {
    const id = generateAccountPublicId('643', createdAt);
    expect(id).toMatch(/^6431126\d{8}$/);
    expect(normalizeAccountPublicId(id)).toBe(id);
  });

  it('отклоняет годы за пределами 2000–2099 и некорректную дату', () => {
    for (const date of ['1999-12-31', '2100-01-01', 'invalid']) {
      expect(() => generateAccountPublicId('643', new Date(date))).toThrow(RangeError);
    }
  });

  it('не выдаёт номер при неверном коде страны', () => {
    for (const country of ['51', 'RU', '6430', '001', '983', '999']) {
      expect(() => generateAccountPublicId(country, createdAt)).toThrow(RangeError);
    }
  });

  it('требует целую случайную часть от 0 до 9 999 999', () => {
    for (const serial of [-1, 0.1, NaN, 10_000_000]) {
      expect(() => generateAccountPublicId('643', createdAt, serial)).toThrow(RangeError);
    }
  });

  it('принимает неразрывные пробелы из скопированного номера', () => {
    expect(normalizeAccountPublicId('051\u00a0112\u202f648 271 931')).toBe('051112648271931');
  });

  it('исключает служебный ID, другие версии и типы даже с верной контрольной цифрой', () => {
    const values = ['000000000000000', '000 000 000 000 000', '643212648271936', '643122648271939', '643132648271936'];
    for (const value of values) {
      expect(normalizeAccountPublicId(value)).toBeUndefined();
    }
  });

  it('не приводит числа к строкам и не пропускает посторонние символы', () => {
    const values = [
      null, 643112648271930, '', '64311264827193', '0643112648271930',
      '643-112648271930', '643\t112648271930', '643112648271930\n', '64311264827193О',
    ];
    for (const value of values) {
      expect(normalizeAccountPublicId(value)).toBeUndefined();
    }
  });

  it('замечает любую одиночную замену и перестановку соседних разных цифр', () => {
    const id = '051112648271931';
    for (let i = 0; i < id.length; i++) {
      for (const digit of '0123456789') {
        if (digit === id[i]) continue;
        expect(normalizeAccountPublicId(id.slice(0, i) + digit + id.slice(i + 1))).toBeUndefined();
      }
      if (i + 1 < id.length && id[i] !== id[i + 1]) {
        const swapped = id.slice(0, i) + id[i + 1] + id[i] + id.slice(i + 2);
        expect(normalizeAccountPublicId(swapped)).toBeUndefined();
      }
    }
  });
});
