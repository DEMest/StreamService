import type { Request, Response } from 'express';

export const sizes = { '1': 1080, '2': 720, '3': 720, '4': 480, composite: 1080 };
export type Source = keyof typeof sizes;
export const org = 'player-demo';
export const eventId = 'android-player-demo';
export const archive = (bout: string, end: Date) =>
  `/api/v1/public/events/${eventId}/bouts/${bout}/recording/${end.getTime()}`;

export function master(source: Source) {
  const high = sizes[source];
  return '#EXTM3U\n' + [high, 360].map(height => {
    const width = Math.round(height * 8 / 9) * 2;
    const bitrate = height > 720 ? 3500000 : height > 480 ? 1900000 : height > 360 ? 1100000 : 650000;
    return `#EXT-X-STREAM-INF:BANDWIDTH=${bitrate},RESOLUTION=${width}x${height}\n${height}/index.m3u8\n`;
  }).join('');
}

// Сегменты заранее закодированы с GOP 2 с. На границе цикла сбрасывается PTS.
export function liveWindow(first: number) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2',
    `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / 16)}`];
  for (let n = first; n < first + 6; n++) {
    if (n !== first && n % 16 === 0) lines.push('#EXT-X-DISCONTINUITY');
    lines.push('#EXTINF:2.000,', `${String(n % 16).padStart(2, '0')}.ts?seq=${n}`);
  }
  return lines.join('\n') + '\n';
}

export function mediaHandler(root: string, archives: Map<string, Source>) {
  const epoch = Date.now();
  return (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const playlist = (text: string) => res.type('application/vnd.apple.mpegurl').send(text);
    const segment = (source: Source, height: number, name: string) =>
      res.type(name.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl').sendFile(name, { root: `${root}/${source}/${height}` });
    const match = /^\/api\/v1\/public\/orgs\/player-demo\/streams\/(mat-[1-4]|composite)\/live\/hls\/(.+)$/.exec(req.path);
    if (match) {
      const source = match[1].replace('mat-', '') as Source;
      if (match[2] === 'master.m3u8') return playlist(master(source));
      const part = /^(\d+)\/(index\.m3u8|(?:0\d|1[0-5])\.ts)$/.exec(match[2]);
      if (part && [sizes[source], 360].includes(Number(part[1]))) {
        if (part[2] === 'index.m3u8') return playlist(liveWindow(Math.floor((Date.now() - epoch) / 2000)));
        return segment(source, Number(part[1]), part[2]);
      }
    }
    const cut = req.path.lastIndexOf('/');
    const source = archives.get(req.path.slice(0, cut));
    const file = req.path.slice(cut + 1);
    if (source && /^(vod\.m3u8|(?:0\d|1[0-5])\.ts)$/.test(file)) {
      return segment(source, sizes[source], file);
    }
    return res.sendStatus(404);
  };
}
