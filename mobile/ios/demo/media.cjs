const { readdirSync, readFileSync } = require('node:fs');

// При повторе ролика временные метки начинаются с нуля. Номер сегмента
// в скользящем окне продолжает расти и одинаков для обоих вариантов качества.
function playlist(first = 0, prefix = '') {
  const live = !prefix;
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2',
    `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / 16)}`,
    `#EXT-X-MAP:URI="${prefix}init.mp4"`];
  for (let i = first; i < first + (live ? 6 : 16); i++) {
    if (i !== first && i % 16 === 0) lines.push('#EXT-X-DISCONTINUITY');
    lines.push('#EXTINF:2.000,', `${prefix}${i % 16}.m4s` + (live ? `?seq=${i}` : ''));
  }
  if (!live) lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

function installMedia(router, root, files) {
  const epoch = Date.now();
  for (const slug of readdirSync(root)) {
    const source = `${root}/${slug}`;
    const base = `/v1/public/orgs/bars/streams/${slug}/live/hls`;
    const [high, low] = readdirSync(source).map(Number).sort((a, b) => b - a);
    files.set(slug, readFileSync(`${source}/${low}/thumbnail.jpg`));
    const master = ['#EXTM3U', '#EXT-X-INDEPENDENT-SEGMENTS'];
    for (const height of [high, low]) {
      const width = Math.round(height * 8 / 9) * 2;
      master.push(`#EXT-X-STREAM-INF:BANDWIDTH=${height * 1000},RESOLUTION=${width}x${height}`, `${height}/index.m3u8`);
      router.get(`${base}/${height}/index.m3u8`, (_, res) => {
        res.set('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl')
          .send(playlist(Math.floor((Date.now() - epoch) / 2000)));
      });
      router.get(`${base}/${height}/:part`, (req, res) => {
        const { part } = req.params;
        if (!/^(init\.mp4|(?:\d|1[0-5])\.m4s)$/.test(part)) return res.sendStatus(404);
        res.type('video/mp4').sendFile(part, { root: `${source}/${height}` });
      });
    }
    router.get(`${base}/master.m3u8`, (_, res) => res.type('application/vnd.apple.mpegurl').send(master.join('\n') + '\n'));
    // У архива те же фрагменты, но фиксированная шкала времени без повторов.
    const vod = playlist(0, `/api${base}/${high}/`);
    files.set(`${slug}/vod.m3u8`, vod);
    if (slug === 'mat-1' || slug === 'composite') {
      const archive = `/v1/public/orgs/bars/streams/${slug}/broadcasts/novosibirsk-open/recording/hls`;
      router.get(`${archive}/master.m3u8`, (_, res) => res.type('application/vnd.apple.mpegurl').send(vod));
    }
  }
}

module.exports = { installMedia };
