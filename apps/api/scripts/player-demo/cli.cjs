const { execFileSync, fork } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { render } = require('./render.cjs');

const [action, option] = process.argv.slice(2).filter(arg => arg !== '--');
const root = path.resolve(__dirname, '../..');
const cache = path.join(root, 'node_modules/.cache/player-demo');
const state = path.join(cache, 'run.json');
const control = path.join(cache, 'ctl');
const label = 'ru.ligalive.player-demo';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const secret = () => randomBytes(18).toString('hex');

function removeDatabase(id) {
  // Удаляем исключительно контейнер, созданный текущим экземпляром стенда.
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Некорректный ID контейнера');
  if (docker('ps', '-aq', '--no-trunc', '--filter', 'label=' + label, '--filter', 'id=' + id) === id) {
    docker('stop', '-t', '3', id);
  }
}

async function stop() {
  if (!fs.existsSync(state)) return;
  const { id } = JSON.parse(fs.readFileSync(state, 'utf8'));
  await new Promise((resolve, reject) => {
    const socket = net.connect(control, () => socket.write('stop'));
    socket.setTimeout(15000, () => socket.destroy(new Error('Стенд не отвечает')));
    socket.on('error', error => ['ENOENT', 'ECONNREFUSED'].includes(error.code) ? resolve() : reject(error));
    socket.resume().on('end', resolve);
  });
  removeDatabase(id);
  fs.unlinkSync(state);
  console.log('Стенд остановлен');
}

async function start(mode) {
  if (fs.existsSync(state)) throw new Error('Стенд уже создан. Используйте pnpm demo:reset');
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  fs.chmodSync(cache, 0o700);
  const media = render(cache);
  const password = secret();
  // В сообщении об ошибке execFileSync печатает аргументы команды.
  // Docker читает значение переменной из окружения дочернего процесса.
  const id = execFileSync('docker', ['run', '-d', '--rm', '--label', label, '--name', 'liga-player-demo-db',
    '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_DB=player_demo', '-e', 'POSTGRES_PASSWORD',
    '-p', '127.0.0.1::5432', 'postgres:16-alpine'], {
    env: { ...process.env, POSTGRES_PASSWORD: password }, encoding: 'utf8',
  }).trim();
  let child;
  try {
    const port = docker('port', id, '5432/tcp').split(':').pop();
    const env = {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development',
      DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/player_demo`,
      JWT_SECRET: secret(), MEDIA_DIR: media, CONTROL: control, MODE: mode, VIEWER_PASSWORD: secret().slice(0, 16),
    };
    fs.writeFileSync(state, JSON.stringify({ id, mode }), { flag: 'wx', mode: 0o600 });
    for (let n = 0; n < 60; n++) {
      try { docker('exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); break; }
      catch { await delay(500); }
    }
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
    const log = fs.openSync(path.join(cache, 'server.log'), 'w', 0o600);
    child = fork(path.join(__dirname, 'server.ts'), [], {
      cwd: root, env, execArgv: ['-r', 'ts-node/register'],
      detached: true, stdio: ['ignore', log, log, 'ipc'],
    });
    fs.closeSync(log);
    await new Promise((resolve, reject) => {
      child.once('message', resolve);
      child.once('error', reject);
      child.once('exit', () => reject(new Error('Не удалось запустить API. Проверьте ' + cache + '/server.log')));
    });
    child.disconnect();
    child.unref();
    console.log(`Стенд ${mode} · http://127.0.0.1:3101/v1/public/events\nviewer@example.org  ${env.VIEWER_PASSWORD}`);
  } catch (error) {
    child?.kill();
    removeDatabase(id);
    fs.rmSync(state, { force: true });
    throw error;
  }
}

async function main() {
  if (!['start', 'stop', 'reset'].includes(action) || (option && !['single', 'composite'].includes(option))) {
    throw new Error('pnpm demo:start [single|composite], demo:reset [single|composite] или demo:stop');
  }
  const mode = option || (fs.existsSync(state) && JSON.parse(fs.readFileSync(state, 'utf8')).mode) || 'single';
  if (action !== 'start') await stop();
  if (action !== 'stop') await start(mode);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
