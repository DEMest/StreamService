import { readFileSync } from 'fs';
import { join } from 'path';
import { ImageResponse } from 'next/og';
import { Letters } from '@/components/afisha/Letters';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'ЛИГА LIVE';

// Мессенджеры могут обрезать превью до центрального квадрата.
// В нём остаются знак и надпись из шапки. Для кириллицы не нужен сетевой шрифт.
const mark = readFileSync(join(process.cwd(), 'public/icon-512.png')).toString('base64');

export default function Image() {
  return new ImageResponse(
    <div style={{
      ...size, display: 'flex', flexDirection: 'column', justifyContent: 'center',
      alignItems: 'center', background: 'white', color: '#101012',
    }}>
      {['#ff4a26', '#2348e8'].map((color, i) => (
        <div key={color} style={{
          position: 'absolute', top: -135, left: i ? 976 : -676, width: 900, height: 900,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          borderRadius: '50%', border: '2px solid ' + color,
        }}>
          <div style={{ width: 848, height: 848, borderRadius: '50%', background: color }} />
        </div>
      ))}
      <img src={`data:image/png;base64,${mark}`} width={340} height={340} alt="" />
      <div style={{ display: 'flex', marginTop: -32, marginBottom: 52, transform: 'skewX(-9deg) scale(.9)' }}>
        <Letters text={alt} />
      </div>
    </div>,
    size,
  );
}
