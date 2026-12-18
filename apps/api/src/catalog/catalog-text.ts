import { alpha2ToAlpha3, alpha3ToAlpha2, getSimpleAlpha2Code } from 'i18n-iso-countries';

const ioc = new Map(Object.entries({
  ALG: 'DZ', ANG: 'AO', AUT: 'AT', BAN: 'BD', BAR: 'BB', BLZ: 'BZ', BER: 'BM', BRN: 'BH',
  BUL: 'BG', CHI: 'CL', CRO: 'HR', DEN: 'DK', ESA: 'SV', FIJ: 'FJ', GER: 'DE', GRE: 'GR',
  INA: 'ID', IRI: 'IR', KSA: 'SA', LAT: 'LV', LBA: 'LY', LIB: 'LB', MAS: 'MY', MGL: 'MN',
  NED: 'NL', NGR: 'NG', PHI: 'PH', POR: 'PT', PUR: 'PR', RSA: 'ZA', SLO: 'SI', SUI: 'CH',
  TPE: 'TW', UAE: 'AE', URU: 'UY', VIE: 'VN', ZIM: 'ZW',
}));
const regions = new Intl.DisplayNames('ru', { type: 'region' });

export function countryCode(value?: string): string | undefined {
  if (!value) return;
  const code = value.trim().toUpperCase().split('-')[0];
  if (/^[A-Z]{2}$/.test(code) && alpha2ToAlpha3(code)) return code;
  if (/^[A-Z]{3}$/.test(code)) return ioc.get(code) ?? alpha3ToAlpha2(code);
  return getSimpleAlpha2Code(value, 'ru') ?? getSimpleAlpha2Code(value, 'en');
}

export function countryName(code?: string, fallback?: string) {
  return code && /^[A-Z]{2}$/.test(code) ? regions.of(code) : fallback;
}

const sports = new Map(Object.entries({
  fs: 'Вольная борьба', gr: 'Греко-римская борьба', ww: 'Женская борьба', bw: 'Пляжная борьба',
  gp: 'Грэпплинг', gi: 'Грэпплинг ги', gng: 'Грэпплинг', pankration: 'Панкратион',
}));
export function discipline(sport: string) {
  return sports.get(sport.toLowerCase()) ?? (/^[a-z]{2,6}$/i.test(sport) ? sport.toUpperCase() : sport);
}

const ages = new Map(Object.entries({
  senior: 'Взрослые', seniors: 'Взрослые', veteran: 'Ветераны', veterans: 'Ветераны',
  junior: 'Юниоры', juniors: 'Юниоры', cadet: 'Кадеты', cadets: 'Кадеты',
}));
export function ageLabel(age: string) {
  return ages.get(age.toLowerCase()) ?? (/^u\d+$/i.test(age) ? age.toUpperCase() : age);
}

// Нормализация применяется только при поиске. Она не доказывает тождество людей.
export const transliteration = new Map(Array.from('абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
  .map((letter, i) => [letter, [
    'a', 'b', 'v', 'g', 'd', 'e', 'e', 'zh', 'z', 'i', 'y', 'k', 'l', 'm', 'n',
    'o', 'p', 'r', 's', 't', 'u', 'f', 'kh', 'ts', 'ch', 'sh', 'shch', '', 'y', '', 'e', 'yu', 'ya',
  ][i]]) as [string, string][]);

export function latin(text: string) {
  return text.toLowerCase().replace(/[а-яё]/g, c => transliteration.get(c) ?? c)
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
}

export function contains(search: string, ...parts: (string | undefined | null)[]) {
  const term = latin(search);
  if (!term) return false;
  const haystack = latin(parts.filter(Boolean).join(' '));
  return term.split(' ').every(token => haystack.includes(token));
}

export function isDay(day: string): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day;
}
