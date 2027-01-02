const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function render(cache) {
  const script = path.join(__dirname, 'render.sh');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(script)).digest('hex').slice(0, 12);
  const target = path.join(cache, hash);
  if (fs.existsSync(path.join(target, 'ready'))) return target;
  const font = path.resolve(__dirname, '../../../../mobile/android/apps/liga-live/src/main/res/font/manrope.ttf');
  fs.mkdirSync(target, { recursive: true });
  const image = execFileSync('docker', ['inspect', 'streamservice-mediamtx-dev', '--format', '{{.Image}}'],
    { encoding: 'utf8' }).trim();
  execFileSync('docker', ['run', '--rm', '--network', 'none', '--entrypoint', '/bin/sh',
    '-v', target + ':/out', '-v', script + ':/render.sh:ro', '-v', font + ':/font.ttf:ro',
    image, '/render.sh'], { stdio: 'inherit' });
  fs.writeFileSync(path.join(target, 'ready'), '');
  return target;
}
module.exports = { render };
