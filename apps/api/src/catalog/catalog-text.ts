import { alpha2ToAlpha3, alpha3ToAlpha2, getSimpleAlpha2Code } from 'i18n-iso-countries';

// Поставщики используют коды НОК даже в поле iso_code. NMK встречается у BIKILA для MKD.
const ioc = new Map(Object.entries({
  ALG: 'DZ', ANG: 'AO', ANT: 'AG', ARU: 'AW', ASA: 'AS', AUT: 'AT', BAH: 'BS', BAN: 'BD',
  BAR: 'BB', BER: 'BM', BHU: 'BT', BIZ: 'BZ', BLZ: 'BZ', BOT: 'BW', BRN: 'BH', BRU: 'BN',
  BUL: 'BG', BUR: 'BF', CAM: 'KH', CAY: 'KY', CGO: 'CG', CHA: 'TD', CHI: 'CL', CRC: 'CR',
  CRO: 'HR', DEN: 'DK', ESA: 'SV', FIJ: 'FJ', GAM: 'GM', GBS: 'GW', GEQ: 'GQ', GER: 'DE',
  GRE: 'GR', GRN: 'GD', GUA: 'GT', GUI: 'GN', HAI: 'HT', HON: 'HN', INA: 'ID', IRI: 'IR',
  ISV: 'VI', IVB: 'VG', KOS: 'XK', KSA: 'SA', KUW: 'KW', LAT: 'LV', LBA: 'LY', LES: 'LS',
  LIB: 'LB', MAD: 'MG', MAS: 'MY', MAW: 'MW', MGL: 'MN', MON: 'MC', MRI: 'MU', MTN: 'MR',
  MYA: 'MM', NCA: 'NI', NED: 'NL', NEP: 'NP', NGR: 'NG', NIG: 'NE', NMK: 'MK', OMA: 'OM',
  PAR: 'PY', PHI: 'PH', PLE: 'PS', POR: 'PT', PUR: 'PR', RSA: 'ZA', SAM: 'WS', SEY: 'SC',
  SKN: 'KN', SLO: 'SI', SOL: 'SB', SRI: 'LK', SUD: 'SD', SUI: 'CH', TAN: 'TZ', TGA: 'TO',
  TOG: 'TG', TPE: 'TW', UAE: 'AE', URU: 'UY', VAN: 'VU', VIE: 'VN', VIN: 'VC', ZAM: 'ZM',
  ZIM: 'ZW',
}));
const regions = new Intl.DisplayNames('ru', { type: 'region' });

export function countryCode(value?: string): string | undefined {
  if (!value) return;
  const code = value.trim().toUpperCase().split('-')[0];
  if (/^[A-Z]{2}$/.test(code) && alpha2ToAlpha3(code)) return code;
  if (/^[A-Z]{3}$/.test(code)) return ioc.get(code) ?? alpha3ToAlpha2(code);
  return getSimpleAlpha2Code(value.trim(), 'ru') ?? getSimpleAlpha2Code(value.trim(), 'en');
}

export function matchesCountry(filter: string, item: { countryCode?: string; country?: string }) {
  // У кода страны только точное совпадение. Поиск подстроки RU также вернул бы Беларусь.
  const iso = countryCode(filter);
  return iso ? iso === item.countryCode : contains(filter, item.country);
}

export function countryName(code?: string, fallback?: string) {
  return code && /^[A-Z]{2}$/.test(code) ? regions.of(code) : fallback;
}

const sports = new Map(Object.entries({
  fs: 'Вольная борьба', gr: 'Греко-римская борьба', ww: 'Женская борьба', bw: 'Пляжная борьба',
  ll: 'Вольная борьба', lf: 'Женская борьба',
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

// Одно название может соответствовать нескольким кодам, например FS и LL.
export function categoryFilter(field: 'discipline' | 'ageGroup', term: string) {
  const labels = field === 'discipline' ? sports : ages;
  const label = field === 'discipline' ? discipline(term) : ageLabel(term);
  const codes = [...labels].flatMap(([code, name]) => contains(label, name) ? [code] : []);
  return { label, codes };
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
