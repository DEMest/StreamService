import type { CSSProperties } from 'react';
import { clean } from './design';
// Плакатный алфавит афиши. Сетка 100 единиц, наклон и задержка свои у каждой строки.
const a: Record<string, [number, string]> = {
  А: [77, 'M16 0H61L77 100H47L45 82H31L29 100H0ZM38 18L33 63H43Z'],
  Б: [70, 'M0 0H65V21H28V36H41Q69 36 69 57V78Q69 100 41 100H0ZM28 54V81H34Q41 81 41 73V62Q41 54 34 54Z'],
  В: [
    70,
    'M0 0H37Q67 0 67 21V32Q67 44 54 48Q69 51 69 66V77Q69 100 40 100H0ZM28 18V40H32Q40 40 40 33V25Q40 18 32 18ZM28 57V82H34Q41 82 41 74V65Q41 57 34 57Z',
  ],
  Г: [58, 'M0 0H58V21H28V100H0Z'],
  Д: [88, 'M15 0H78V79H87V113H63V100H24V113H0V79H7C12 63 14 33 15 0ZM38 21C37 43 35 65 32 79H50V21Z'],
  Е: [61, 'M0 0H60V21H28V38H58V58H28V79H61V100H0Z'],
  Ё: [61, 'M0 0H60V21H28V38H58V58H28V79H61V100H0ZM5 -20H26V-5H5ZM34 -20H55V-5H34Z'],
  Ж: [115, 'M0 0H28L40 38H44V0H71V38H75L87 0H115L98 47L115 100H86L75 59H71V100H44V59H40L29 100H0L17 47Z'],
  З: [
    69,
    'M1 34V22Q1 -1 34 -1Q67 -1 67 22V31Q67 44 53 48Q68 51 68 67V78Q68 101 34 101Q0 101 0 79V65H28V75Q28 82 34 82Q40 82 40 75V65Q40 57 31 57H23V39H31Q39 39 39 32V25Q39 18 34 18Q28 18 28 25V34Z',
  ],
  И: [75, 'M0 0H26V44L25 57L47 0H75V100H49V55L50 44L28 100H0Z'],
  Й: [75, 'M0 0H26V44L25 57L47 0H75V100H49V55L50 44L28 100H0ZM13 -21H30Q37 -10 45 -21H62C62 3 13 3 13 -21Z'],
  К: [75, 'M0 0H28V38H31L44 0H74L54 47L75 100H44L31 59H28V100H0Z'],
  Л: [78, 'M14 0H78V100H50V21H39L36 68C34 94 27 101 0 100V78Q8 79 9 66Z'],
  М: [92, 'M0 0H37L46 48L55 0H92V100H67V43L56 100H36L25 43V100H0Z'],
  Н: [72, 'M0 0H28V37H44V0H72V100H44V58H28V100H0Z'],
  О: [
    71,
    'M0 24C0 7 15 -1 35.5 -1S71 7 71 24V76C71 93 56 101 35.5 101S0 93 0 76ZM29 26V74Q29 82 35.5 82Q42 82 42 74V26Q42 18 35.5 18Q29 18 29 26Z',
  ],
  П: [72, 'M0 0H72V100H44V21H28V100H0Z'],
  Р: [68, 'M0 0H38Q68 0 68 21V42Q68 65 39 65H28V100H0ZM28 18V46H33Q41 46 41 39V25Q41 18 33 18Z'],
  С: [
    70,
    'M0 25C0 8 13 -1 35 -1S70 8 70 25V40H41V26Q41 18 35 18Q29 18 29 26V74Q29 82 35 82Q41 82 41 74V57H70V75C70 92 57 101 35 101S0 92 0 75Z',
  ],
  Т: [71, 'M0 0H71V21H50V100H21V21H0Z'],
  У: [74, 'M0 0H29L38 44L46 0H74L52 77Q46 100 23 100H4V80H17Q26 80 25 72Z'],
  Ф: [
    97,
    'M35 0H62V9Q97 9 97 34V64Q97 89 62 89V100H35V89Q0 89 0 64V34Q0 9 35 9ZM37 28Q26 28 26 37V61Q26 70 37 70ZM60 28V70Q71 70 71 61V37Q71 28 60 28Z',
  ],
  Х: [75, 'M0 0H30L38 30L45 0H75L58 47L75 100H44L37 69L30 100H0L17 47Z'],
  Щ: [105, 'M0 0H25V79H36V0H61V79H72V0H97V79H105V113H82V100H0Z'],
  Ы: [95, 'M0 0H28V35H39Q64 35 64 58V79Q64 100 38 100H0ZM28 54V81H32Q39 81 39 75V61Q39 54 32 54ZM68 0H95V100H68Z'],
  Ь: [68, 'M0 0H28V35H40Q68 35 68 58V79Q68 100 39 100H0ZM28 54V81H33Q40 81 40 75V61Q40 54 33 54Z'],
  Ц: [81, 'M0 0H27V79H43V0H70V79H80V114H56V100H0Z'],
  Э: [
    71,
    'M1 35V24Q1 -1 35 -1Q71 -1 71 24V76Q71 101 35 101Q1 101 1 77V65H29V75Q29 82 35 82Q42 82 42 75V60H19V40H42V25Q42 18 35 18Q29 18 29 25V35Z',
  ],
  Ч: [72, 'M0 0H28V35Q28 44 36 44H44V0H72V100H44V63H30Q0 63 0 42Z'],
  Ш: [98, 'M0 0H25V79H36V0H61V79H72V0H97V100H0Z'],
  Ю: [
    99,
    'M0 0H26V40H33V24Q33 0 66 0Q99 0 99 24V76Q99 100 66 100Q33 100 33 76V60H26V100H0ZM60 25V75Q60 82 66 82Q72 82 72 75V25Q72 18 66 18Q60 18 60 25Z',
  ],
  '5': [
    65,
    'M2 0H62V20H27V37Q38 30 49 34Q64 37 64 58V78Q64 100 32 100Q0 100 0 79V68H25V75Q25 82 32 82Q39 82 39 75V57Q39 50 32 50Q26 50 25 57H2Z',
  ],
  '6': [
    66,
    'M0 25Q0 0 33 0Q66 0 66 25V31H41V25Q41 18 33 18Q25 18 25 25V42Q38 34 49 38Q66 40 66 60V78Q66 100 33 100Q0 100 0 78ZM25 60V75Q25 82 33 82Q41 82 41 75V60Q41 54 33 54Q25 54 25 60Z',
  ],
  '7': [63, 'M0 0H62V20L38 100H9L36 20H0Z'],
  '8': [
    66,
    'M0 23Q0 0 33 0Q66 0 66 23V32Q66 44 55 49Q66 54 66 67V78Q66 100 33 100Q0 100 0 78V67Q0 54 11 49Q0 44 0 32ZM26 24V35Q26 41 33 41Q40 41 40 35V24Q40 18 33 18Q26 18 26 24ZM26 64V76Q26 82 33 82Q40 82 40 76V64Q40 58 33 58Q26 58 26 64Z',
  ],
  Я: [72, 'M72 0V100H44V63H40L30 100H0L15 58Q2 53 2 38V21Q2 0 31 0ZM44 18H39Q30 18 30 25V37Q30 45 39 45H44Z'],
  L: [58, 'M0 0H28V79H58V100H0Z'],
  I: [28, 'M0 0H28V100H0Z'],
  V: [75, 'M0 0H30L38 69L46 0H75L59 100H16Z'],
  '0': [
    65,
    'M0 22Q0 0 32 0Q65 0 65 22V78Q65 100 32 100Q0 100 0 78ZM26 25V75Q26 82 32 82Q39 82 39 75V25Q39 18 32 18Q26 18 26 25Z',
  ],
  '1': [45, 'M0 14L21 0H45V100H17V34H0Z'],
  '2': [65, 'M0 36V23Q0 0 32 0Q65 0 65 23Q65 43 31 79H64V100H0V81Q39 37 39 26Q39 18 32 18Q25 18 25 26V36Z'],
  '3': [
    66,
    'M1 31V20Q1 0 33 0Q65 0 65 22V33Q65 45 53 48Q65 51 65 63V77Q65 100 33 100Q0 100 0 78V67H26V75Q26 82 33 82Q39 82 39 75V64Q39 57 31 57H20V39H31Q39 39 39 32V25Q39 18 33 18Q26 18 26 25V31Z',
  ],
  '4': [69, 'M28 0H62V58H69V78H62V100H36V78H0V58ZM36 28L22 58H36Z'],
};
for (const [latin, cyrillic] of Object.entries({
  A: 'А',
  B: 'В',
  C: 'С',
  E: 'Е',
  H: 'Н',
  K: 'К',
  M: 'М',
  O: 'О',
  P: 'Р',
  T: 'Т',
  X: 'Х',
}))
  a[latin] = a[cyrillic];
a['9'] = [
  66,
  'M66 75Q66 100 33 100Q0 100 0 75V69H25V76Q25 82 32 82Q40 82 40 75V56Q36 61 24 61Q0 61 0 38V22Q0 0 33 0Q66 0 66 23ZM26 24V37Q26 43 33 43Q40 43 40 37V24Q40 17 33 17Q26 17 26 24Z',
];
a['Ъ'] = [86, 'M0 0H44V36H56Q84 36 84 60V78Q84 100 56 100H16V21H0ZM44 54V81H49Q57 81 57 73V62Q57 54 49 54Z'];
a['-'] = a['—'] = a['–'] = [39, 'M2 42H37V63H2Z'];
a['.'] = [26, 'M1 76H25V100H1Z'];
a['…'] = [78, 'M1 76H22V100H1ZM28 76H49V100H28ZM55 76H76V100H55Z'];
a['/'] = [52, 'M33 0H52L19 100H0Z'];
a[':'] = [26, 'M1 76H25V100H1ZM1 20H25V44H1Z'];
a['«'] = [55, 'M0 46L15 25H28L15 50L28 75H15L0 54ZM25 46L40 25H53L40 50L53 75H40L25 54Z'];
a['»'] = [55, 'M53 46L38 25H25L38 50L25 75H38L53 54ZM28 46L13 25H0L13 50L0 75H13L28 54Z'];

function layout(input: string) {
  const text = clean(input, 320).toUpperCase() || 'ЛИГА LIVE';
  const top = /[ЁЙ]/.test(text) ? -22 : -1,
    bottom = /[ЩДЦ]/.test(text) ? 114 : 101;
  const glyphs = [];
  let x = 0;
  const chars = Array.from(text);
  for (let index = 0; index < chars.length; index++) {
    const c = chars[index];
    if (c === ' ') {
      x += 22;
      continue;
    }
    if (!a[c]) return { text };
    const [w, path] = a[c];
    glyphs.push({ x, path, index });
    x += w + 4;
  }
  return { text, glyphs, width: x - 4, top, height: bottom - top };
}

export function Letters({ text, className = '' }: { text: string; className?: string }) {
  const line = layout(text);
  return (
    <svg
      className={`type ${className}`}
      role="img"
      aria-label={line.text}
      preserveAspectRatio="none"
      fill="currentColor"
      viewBox={line.glyphs ? `0 ${line.top} ${line.width} ${line.height}` : '0 0 670 104'}
      fillRule="evenodd"
    >
      {line.glyphs ? (
        line.glyphs.map(({ x, path, index }) => (
          <g key={index} transform={`translate(${x})`}>
            <path d={path} style={{ '--i': index } as CSSProperties} />
          </g>
        ))
      ) : (
        <text
          x="0"
          y="91"
          textLength="670"
          lengthAdjust="spacingAndGlyphs"
          fontFamily="Arial, sans-serif"
          fontSize="118"
          fontWeight="900"
        >
          {line.text}
        </text>
      )}
    </svg>
  );
}
const shapes = new Map<string, Path2D>();
export function drawType(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  skew = 0.04
) {
  const line = layout(text);
  ctx.save();
  ctx.translate(x + h * skew, y);
  ctx.transform(1, 0, -skew, 1, 0, 0);
  if (line.glyphs) {
    ctx.scale(w / line.width, h / line.height);
    ctx.translate(0, -line.top);
    for (const g of line.glyphs) {
      if (!shapes.has(g.path)) shapes.set(g.path, new Path2D(g.path));
      ctx.save();
      ctx.translate(g.x, 0);
      ctx.fill(shapes.get(g.path)!, 'evenodd');
      ctx.restore();
    }
  } else {
    ctx.font = '900 100px Arial, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const size = ctx.measureText(line.text);
    ctx.scale(
      w / Math.max(1, size.width),
      h / Math.max(1, size.actualBoundingBoxAscent + size.actualBoundingBoxDescent)
    );
    ctx.fillText(line.text, 0, size.actualBoundingBoxAscent);
  }
  ctx.restore();
}
