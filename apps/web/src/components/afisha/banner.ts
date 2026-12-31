import {
  clean,
  splitTitle,
  colors,
  styleFor,
  validDay,
  dayLabel,
  artPath,
  type Color,
  type Discipline,
} from './design';
import { drawType } from './Letters';

export const formats = {
  ticket: { name: 'Карточка', width: 1600, height: 900 },
  poster: { name: 'В Студию', width: 720, height: 960 },
  wide: { name: 'Главная', width: 1920, height: 1080 },
};

type Context = CanvasRenderingContext2D;
type Arrangement = { cost: number; lines: string[] };
export type Draft = {
  format: keyof typeof formats;
  key: Discipline;
  color: Color;
  title: string;
  city: string;
  date: string;
};
const images = new Map<string, Promise<HTMLImageElement>>();
async function load(src: string) {
  if (!images.has(src)) {
    const pic = new Image();
    pic.src = src;
    images.set(
      src,
      pic
        .decode()
        .then(() => pic)
        .catch((err) => {
          images.delete(src);
          throw err;
        })
    );
  }
  return images.get(src)!;
}
// Для длинной афиши балансируем строки целиком. В экспорт попадает вся надпись.
export function arrange(value: string, max = 6) {
  const text = clean(value, 160).toUpperCase();
  if (text.length < 23) return splitTitle(text);
  const words = text.split(' ').flatMap((word) => {
    const chars = Array.from(word);
    if (chars.length < 24) return [word];
    const width = Math.ceil(chars.length / Math.min(max, Math.ceil(chars.length / 22)));
    const parts = [];
    while (chars.length) parts.push(chars.splice(0, width).join(''));
    return parts;
  });
  const count = Math.min(max, words.length, Math.max(2, Math.ceil(text.length / 16)));
  const target = text.length / count,
    cache = new Map<string, Arrangement>();
  function place(from: number, slots: number): Arrangement {
    if (slots === 1) {
      const line = words.slice(from).join(' ');
      return { cost: (line.length - target) ** 2, lines: [line] };
    }
    const key = from + '-' + slots;
    if (cache.has(key)) return cache.get(key)!;
    let best: Arrangement = { cost: Infinity, lines: [] };
    for (let to = from + 1; to <= words.length - slots + 1; to++) {
      const section = words.slice(from, to).join(' '),
        tail = place(to, slots - 1);
      const cost = (section.length - target) ** 2 + tail.cost + (words[to - 1].length < 3 ? 13 : 0);
      if (cost < best.cost) best = { cost, lines: [section, ...tail.lines] };
    }
    cache.set(key, best);
    return best;
  }
  return place(0, count).lines;
}
function line(
  ctx: Context,
  text: string,
  x: number,
  y: number,
  size: number,
  maxWidth: number,
  font = 'mono',
  weight = 670,
  align: CanvasTextAlign = 'left'
) {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font =
    weight + ' ' + size + 'px ' + (font === 'mono' ? 'Menlo, Monaco, monospace' : 'Arial, Helvetica, sans-serif');
  ctx.fillText(text, x, y, maxWidth);
  ctx.textAlign = 'left';
}
function path(ctx: Context, points: number[][], color: string, width = 2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}
function orbit(
  ctx: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  angle: number,
  color: string,
  width: number,
  front = false
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.ellipse(0, 0, w, h, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
  ctx.stroke();
  if (front) {
    ctx.beginPath();
    ctx.arc(w * Math.cos(0.92), h * Math.sin(0.92), width * 2.7, 0, 2 * Math.PI);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 1.04, h * 1.04, 0, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}
function round(ctx: Context, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}
function plate(
  ctx: Context,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
  closed: string | false,
  tint: string,
  ink: string
) {
  ctx.save();
  if (!img) {
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(-0.53);
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = i === 3 ? '#ff4924' : ink;
      ctx.lineWidth = i === 3 ? w * 0.075 : w * 0.012;
      ctx.beginPath();
      ctx.ellipse(0, 0, w * (0.48 - i * 0.081), w * (0.27 - i * 0.04), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (closed) {
    const r = Math.min(w * 0.49, h * 0.486);
    round(ctx, x + w * 0.5, y + h * 0.5, r);
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.clip();
    if (closed === 'boxing') ctx.drawImage(img, x + w * 0.5 - r * 1.08, y + h * 0.5 - r * 0.42, r * 2.16, r * 1.44);
    else ctx.drawImage(img, x + w * 0.5 - r * 1.52, y + h * 0.5 - r, r * 3.04, r * 2.03);
  } else {
    const s = Math.min(w / img.width, h / img.height);
    ctx.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s);
  }
  ctx.restore();
}
function title(ctx: Context, text: string, x: number, y: number, w: number, h: number, ink: string, max = 6) {
  const lines = arrange(text, max);
  const unit = Math.min(h / lines.length, w / (Math.max(4, ...lines.map((s) => s.length)) * 0.37), h * 0.69);
  const base = y + (h - unit * lines.length) / 2;
  ctx.fillStyle = ink;
  lines.forEach((s, i) => {
    const span = Math.min(w, s.length * unit * 1.46);
    drawType(ctx, s, x, base + unit * i, span, unit * 0.94);
  });
}
function brand(ctx: Context, logo: HTMLImageElement, x: number, y: number, unit: number, ink: string) {
  ctx.fillStyle = ink;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(logo, 22, 40, 148, 112, x, y, unit * 1.325, unit);
  ctx.restore();
  drawType(ctx, 'ЛИГА LIVE', x + unit * 1.62, y + unit * 0.11, unit * 4.05, unit * 0.78, 0.15);
}
export async function renderBanner(canvas: HTMLCanvasElement, draft: Draft) {
  const mode = draft.format;
  const { width: w, height: h } = formats[mode];
  const style = styleFor(draft.key);
  const [bg, ink] = colors[draft.color];
  const accent = ['ink', 'chalk', 'ice', 'mint', 'lilac', 'gold'].includes(draft.color)
    ? draft.color === 'ice'
      ? '#2151f0'
      : '#ff421c'
    : bg;
  const label = clean(draft.title, 160) || (style.key === 'other' ? 'Турнир' : style.sport);
  const when = validDay(draft.date) ? dayLabel(draft.date, true).toUpperCase() : '';
  const city = clean(draft.city, 55);
  const sport = style.key === 'other' || label.toLowerCase() === style.sport.toLowerCase() ? '' : style.sport;
  const caption = [city, sport].filter(Boolean).join('   ·   ') || 'ЛИГА LIVE';
  const [image, logo] = await Promise.all([
    style.art === 'arena' ? Promise.resolve(null) : load(artPath(style.art)),
    load('/icon-192.png'),
  ]);
  const closeUp = image && ['duel', 'clinch', 'boxing'].includes(style.art);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error('Холст недоступен');
  ctx.imageSmoothingQuality = 'high';
  const paper = mode === 'wide' ? '#ffffff' : bg;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  if (mode === 'ticket') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, 700);
    ctx.clip();
    ctx.lineWidth = 3;
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.38;
    for (const rad of [500, 474]) {
      round(ctx, 1370, 345, rad);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (closeUp) {
      ctx.beginPath();
      ctx.rect(810, 0, w - 810, 700);
      ctx.clip();
      if (style.art === 'boxing') ctx.drawImage(image, 799, 154, 831, 554);
      else ctx.drawImage(image, 765, 79, 960, 640);
    } else {
      ctx.translate(1207, 357);
      ctx.rotate(-0.067);
      plate(ctx, image, -382, -284, 764, 568, false, bg, ink);
    }
    ctx.restore();
    ctx.fillStyle = ink;
    line(ctx, when || (caption === 'ЛИГА LIVE' ? 'СПОРТ' : 'ЛИГА LIVE'), 83, 100, 50, 786);
    title(ctx, label, 85, 200, closeUp ? 679 : 722, 405, ink);
    ctx.save();
    ctx.setLineDash([16, 12]);
    ctx.globalAlpha = 0.58;
    path(
      ctx,
      [
        [0, 700],
        [1600, 700],
      ],
      ink,
      3
    );
    ctx.restore();
    ctx.fillStyle = ink;
    line(ctx, caption, 83, 800, 55, 1260, 'sans');
    path(
      ctx,
      [
        [1444, 832],
        [1510, 766],
      ],
      ink,
      9
    );
    path(
      ctx,
      [
        [1444, 766],
        [1510, 766],
        [1510, 832],
      ],
      ink,
      9
    );
  } else if (mode === 'poster') {
    ctx.save();
    ctx.fillStyle = ink;
    line(ctx, when || (caption === 'ЛИГА LIVE' ? 'СПОРТ' : 'ЛИГА LIVE'), 40, 56, 24, 372);
    if (when) line(ctx, 'ЛИГА LIVE', 680, 56, 20, 198, 'mono', 660, 'right');
    title(ctx, label, 42, 110, 628, 295, ink);
    ctx.beginPath();
    ctx.rect(0, 387, 720, 438);
    ctx.clip();
    ctx.globalAlpha = 0.42;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    for (const r of [300, 315]) {
      round(ctx, 403, 750, r);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (closeUp) ctx.drawImage(image, 0, 414, 720, 480);
    else plate(ctx, image, 32, 394, 656, 429, false, bg, ink);
    ctx.restore();
    ctx.fillStyle = ink;
    ctx.save();
    ctx.setLineDash([9, 7]);
    ctx.globalAlpha = 0.62;
    path(
      ctx,
      [
        [0, 826],
        [720, 826],
      ],
      ink,
      2
    );
    ctx.restore();
    line(ctx, caption, 40, 894, 28, 640, 'sans');
  } else {
    brand(ctx, logo, 79, 83, 53, '#111113');
    ctx.fillStyle = '#111113';
    line(ctx, when || sport.toUpperCase() || 'СПОРТ', 83, 246, 35, 815);
    title(ctx, label, 79, 316, 830, 474, '#101012');
    line(ctx, [city, when ? sport : ''].filter(Boolean).join('   ·   '), 81, 923, 42, 820, 'sans');
    if (!closeUp) orbit(ctx, 1400, 540, 470, 180, -0.34, accent, 6);
    if (closeUp) plate(ctx, image, 895, 112, 973, 858, style.art, bg, '#111113');
    else plate(ctx, image, 946, 112, 912, 858, false, bg, '#111113');
    if (!closeUp) orbit(ctx, 1400, 540, 470, 180, -0.34, accent, 6, true);
    else {
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.setLineDash([6, 8]);
      round(ctx, 1381, 541, 432);
      ctx.stroke();
    }
    line(ctx, '+', 1825, 124, 39, 45);
    line(ctx, '+', 940, 921, 39, 45);
  }
  return canvas;
}
export function jpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((ok, fail) =>
    canvas.toBlob(
      (data) => {
        if (!data || data.size > 2097152) fail(Error('Не удалось подготовить файл до 2 МБ'));
        else ok(data);
      },
      'image/jpeg',
      0.946
    )
  );
}
