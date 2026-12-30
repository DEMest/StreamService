export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
export const pad = (v: number) => String(v).padStart(2, '0');
export const cycle = (v: number, n: number) => ((v % n) + n) % n;
export const clean = (v: unknown, n = 160) =>
  typeof v === 'string'
    ? v
        .normalize('NFC')
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, n)
    : '';
const norm = (v: unknown) =>
  clean(v, 700)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-.,_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const colors = {
  fire: ['#ff4a26', '#101012', 'Мандарин'],
  ice: ['#bedaff', '#101012', 'Лёд'],
  blue: ['#2348e8', '#ffffff', 'Кобальт'],
  gold: ['#f8cf34', '#101012', 'Золото'],
  chalk: ['#f5f4ed', '#101012', 'Мел'],
  ink: ['#141519', '#ffffff', 'Графит'],
  mint: ['#b8e3c9', '#101012', 'Мята'],
  lilac: ['#d8c6ff', '#101012', 'Сирень'],
};
// Даты, заголовки и города примеров доступны только в редакторе.
export type Color = keyof typeof colors;
const designs = [
  ['free', 'Вольная борьба', 'throw', 'fire', 'Кубок Сибири', 'Новосибирск', '2027-02-20'],
  ['judo', 'Дзюдо', 'judo', 'blue', 'Татами Казани', 'Казань', '2027-03-06'],
  ['wrestling', 'Спортивная борьба', 'duel', 'ice', 'Белый ковёр', 'Омск', '2027-03-14'],
  ['greco', 'Греко-римская борьба', 'clinch', 'gold', 'Гран-при Урала', 'Екатеринбург', '2027-03-28'],
  ['women', 'Женская борьба', 'freestyle', 'lilac', 'Весенний старт', 'Красноярск', '2027-04-04'],
  ['sambo', 'Самбо', 'sambo', 'chalk', 'Кубок Алтая', 'Барнаул', '2027-04-17'],
  ['box', 'Бокс', 'boxing', 'gold', 'Вечер бокса', 'Самара', '2027-04-24'],
  ['tkd', 'Тхэквондо', 'taekwondo', 'mint', 'Открытый кубок', 'Уфа', '2027-05-01'],
  ['other', 'Универсальная', 'arena', 'ink', 'Кубок города', 'Томск', '2027-05-08'],
] as const;
export type Discipline = (typeof designs)[number][0];
export type Artwork = (typeof designs)[number][2];
export const artPath = (art: Artwork) =>
  art === 'clinch' ? '/afisha-art/clinch-v2.webp' : '/static/afisha-art-v1/' + art + '.webp';
export const styles = designs.map(([key, sport, art, color, title, city, date]) => ({
  key,
  sport,
  art,
  color,
  title,
  city,
  date,
}));
export const styleFor = (key: Discipline) => styles.find((s) => s.key === key) || styles[styles.length - 1];
export function discipline(value: string): Discipline {
  const s = norm(value);
  if (/дзюдо|judo/.test(s)) return 'judo';
  if (/самбо|sambo/.test(s)) return 'sambo';
  if (/бокс|boxing/.test(s) && !/кикбокс|тайск|kickbox/.test(s)) return 'box';
  if (/тх[еэ]квондо|таэквондо|taekwondo/.test(s)) return 'tkd';
  if (/женск.*борьб|борьб.*женщин|women.?s wrestling|\bww\b/.test(s)) return 'women';
  if (/греко|классическ.*борьб|greco|\bgr\b/.test(s)) return 'greco';
  if (/вольн.*борьб|борьб.*вольн|freestyle|\bfs\b/.test(s)) return 'free';
  if (/борьб|wrestling/.test(s)) return 'wrestling';
  return 'other';
}
export function splitTitle(value: string) {
  const s = clean(value, 160).toUpperCase() || 'ЛИГА LIVE';
  const words = s.split(' ');
  if (words.length === 1) return [s];
  let best = 1,
    score = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '),
      b = words.slice(i).join(' ');
    const next = Math.abs(a.length - b.length) + (i > 1 && words[i - 1].length < 3 ? 6 : 0);
    if (next < score) {
      best = i;
      score = next;
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}
export function shortHeadline(value: string) {
  const title = clean(value);
  if (title.length <= 32) return title;
  const head = title.split(/\s+(?:по|среди|имени|на призы|посвящ[её]нн[а-я]*)\s+|\s+[—–]\s+/i)[0];
  if (head.length >= 8 && head.length <= 32) return head;
  return (title.slice(0, 29).replace(/\s+\S*$/, '') || title.slice(0, 27)) + '…';
}
export const validDay = (s: string) =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export function dayLabel(s: string, year = false) {
  if (!validDay(s)) return '';
  const d = new Date(s + 'T12:00:00Z');
  return d
    .toLocaleDateString('ru-RU', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: year ? 'numeric' : undefined,
    })
    .replace(/\s*г\.$/, '');
}
