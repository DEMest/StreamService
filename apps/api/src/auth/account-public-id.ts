import { randomInt } from 'node:crypto';
import { numericToAlpha2 } from 'i18n-iso-countries';

export const MAIN_ADMIN_PUBLIC_ID = '000000000000000';
const ACCOUNT_V1 = '11'; // Версия 1, тип 1 (личный аккаунт).
const SERIAL_COUNT = 10_000_000;

// Стандартная таблица Дамма. Номер строки — текущее состояние, столбца — следующая цифра.
const DAMM = [
  '0317598642', '7092154863', '4206871359', '1750983426', '6123045978',
  '3674209581', '5869720134', '8945362017', '9438617205', '2581436790',
];

function checkDigit(body: string): string {
  let state = '0';
  for (const digit of body) state = DAMM[Number(state)][Number(digit)];
  return state;
}

export function isAccountCountry(country: string): boolean {
  // В справочнике библиотеки есть дополнительный код 983 (XK) вне M49.
  return typeof country === 'string' && /^\d{3}$/.test(country) &&
    (country === '000' || (country !== '983' && !!numericToAlpha2(country)));
}

export function accountIdSerial(): number {
  return randomInt(SERIAL_COUNT);
}

/** При переносе используем заранее сохранённую случайную часть. Уникальность проверяет БД. */
export function generateAccountPublicId(country: string, createdAt: Date, serial = accountIdSerial()): string {
  if (!isAccountCountry(country)) {
    throw new RangeError('Ожидается трёхзначный код страны или 000');
  }
  const year = createdAt.getUTCFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2099) {
    throw new RangeError('Первая версия ID поддерживает годы с 2000 по 2099');
  }
  if (!Number.isInteger(serial) || serial < 0 || serial >= SERIAL_COUNT) {
    throw new RangeError('Случайная часть ID должна быть целым числом от 0 до 9999999');
  }
  const body = country + ACCOUNT_V1 + String(year).slice(-2) + String(serial).padStart(7, '0');
  return body + checkDigit(body);
}

/** Проверяем формат без обращения к текущему справочнику стран. Старые ссылки должны оставаться рабочими. */
export function normalizeAccountPublicId(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const id = value.replace(/\p{Zs}/gu, '');
  if (!/^\d{15}$/.test(id) || id === MAIN_ADMIN_PUBLIC_ID || id.slice(3, 5) !== ACCOUNT_V1) return;
  if (checkDigit(id.slice(0, -1)) === id[14]) return id;
}
