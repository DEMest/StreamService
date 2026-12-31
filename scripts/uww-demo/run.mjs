import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { startApi } from './api.mjs';
import { graphicsStore } from './graphics.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const apiDir = join(root, 'apps/api');
const webDir = join(root, 'apps/web');
const api = 'http://127.0.0.1:3810';
const web = 'http://127.0.0.1:3811';
const simulator = 'http://127.0.0.1:17891';
const bridge = 'http://127.0.0.1:17890';
const temp = mkdtempSync(join(tmpdir(), 'liga-uww-'));
const mediaDir = join(temp, 'live');
const workers = [];
const runtime = ['podman', 'docker'].find(tool => spawnSync(tool, ['info'], { stdio: 'ignore' }).status === 0);
const container = 'liga-uww-' + randomBytes(8).toString('hex');
const code = randomBytes(6).toString('hex').toUpperCase();
const jwt = randomBytes(32).toString('hex');
let app;
let graphics;
let dbStarted = false;
let stopping = false;

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', ...options }).trim();
}

function child(name, exe, args, env = {}, cwd = temp) {
  const process = spawn(exe, args, {
    cwd, stdio: 'inherit', env: { ...baseEnv, ...env },
  });
  workers.push(process);
  process.on('error', () => stop(1, name + ' не запустился'));
  process.on('exit', () => stop(1, name + ' завершился'));
}

async function stop(exitCode, message) {
  if (stopping) return;
  stopping = true;
  if (message) console.error(message);
  const closed = workers.map(proc => new Promise(resolve => {
    if (proc.exitCode !== null || proc.signalCode) return resolve();
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
  }));
  if (app) await app.close().catch(() => {});
  graphics?.close();
  await Promise.race([Promise.all(closed), sleep(4000)]);
  if (dbStarted && spawnSync(runtime, ['stop', '-t', '3', container], { stdio: 'ignore' }).status !== 0) {
    console.error(`Проверьте остановку контейнера ${container}`);
  }
  rmSync(temp, { force: true, recursive: true });
  process.exit(exitCode);
}

async function waitFor(name, probe, attempts = 90) {
  for (let n = 0; n < attempts && !stopping; n++) {
    try {
      if (await probe()) return;
    } catch { /* Порт или схема ещё не готовы. */ }
    await sleep(500);
  }
  throw new Error('Нет ответа от ' + name);
}

function ffmpegPath() {
  const executable = process.env.FFMPEG || 'ffmpeg';
  if (spawnSync(executable, ['-version'], { stdio: 'ignore' }).status === 0) return executable;
  // Если системного FFmpeg нет, можно использовать уже установленный imageio-ffmpeg.
  const cached = spawnSync('uv', ['run', '--offline', '--no-project', '--python', '3.12', '--with', 'imageio-ffmpeg',
    'python', '-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' });
  if (cached.status === 0) return cached.stdout.trim();
  throw new Error('Укажите путь к FFmpeg в FFMPEG');
}

function video(ffmpeg) {
  mkdirSync(mediaDir);
  child('FFmpeg', ffmpeg, [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=960x540:rate=25',
    '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-g', '50', '-sc_threshold', '0',
    '-f', 'hls', '-hls_time', '2', '-hls_list_size', '40', '-hls_flags',
    'delete_segments+temp_file' + (process.argv.includes('--pdt') ? '+program_date_time' : ''),
    '-hls_segment_filename', 'seg-%05d.ts', 'master.m3u8',
  ], {}, mediaDir);
}

async function database() {
  if (!runtime) throw new Error('Для временного PostgreSQL нужен работающий Podman или Docker');
  const password = randomBytes(24).toString('hex');
  run(runtime, ['run', '--rm', '-d', '--name', container, '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', 'docker.io/library/postgres:16-alpine'],
    { env: { ...process.env, POSTGRES_PASSWORD: password } });
  dbStarted = true;
  const port = run(runtime, ['port', container, '5432']).match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  if (!port) throw new Error('PostgreSQL должен слушать только 127.0.0.1');
  await waitFor('PostgreSQL', () => spawnSync(runtime, ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0);
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
  const prisma = createRequire(join(apiDir, 'package.json')).resolve('prisma/build/index.js');
  run(process.execPath, [prisma, 'migrate', 'deploy'], { cwd: apiDir, env: { ...baseEnv, DATABASE_URL: url } });
  return url;
}

function website() {
  // У демо свои .next и env. Локальная сборка основного проекта может идти параллельно.
  const cwd = join(temp, 'web');
  cpSync(webDir, cwd, {
    recursive: true,
    filter: path => !/^(?:\.next|node_modules|public|\.env.*|.*\.tsbuildinfo)$/.test(basename(path)),
  });
  for (const dir of ['node_modules', 'public']) symlinkSync(join(webDir, dir), join(cwd, dir), 'junction');
  for (const file of ['legal-version.json', 'studio-search.ts']) {
    cpSync(join(apiDir, 'src/common', file), join(temp, 'api/src/common', file));
  }
  const next = createRequire(join(webDir, 'package.json')).resolve('next/dist/bin/next');
  child('Next.js', process.execPath, [next, 'dev', '-H', '127.0.0.1', '-p', '3811'], {
    NEXT_TELEMETRY_DISABLED: '1', API_UPSTREAM: api, NEXT_PUBLIC_SOCKET_URL: api, JWT_SECRET: jwt, SITE_URL: web,
  }, cwd);
}

const baseEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'USERPROFILE', 'LANG']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
try {
  const ffmpeg = ffmpegPath();
  console.log('Готовим отдельную БД и применяем миграции…');
  const db = await database();
  // Настройки рабочих сервисов не должны попасть в локальный стенд.
  for (const key of Object.keys(process.env)) if (!(key in baseEnv)) delete process.env[key];
  Object.assign(process.env, {
    DATABASE_URL: db, JWT_SECRET: jwt, COOKIE_SECURE: 'false', CORS_ORIGIN: web, SITE_URL: web,
    SUPERADMIN_PASSWORD: randomBytes(32).toString('hex'),
    CAPACITY_DEMO: 'true', MEDIAMTX_API_URL: 'http://127.0.0.1:1',
  });
  graphics = await graphicsStore();
  video(ffmpeg);
  console.log('Запускаем API, Студию, Bridge и симулятор…');
  app = await startApi({ api, web, mediaDir, code });
  website();
  child('Симулятор', process.execPath, [join(root, 'apps/bridge/simulator.mjs')]);
  const ready = async url => (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  await waitFor('симулятора', () => ready(simulator));
  child('Bridge', process.execPath, [join(root, 'apps/bridge/bridge.mjs'), '--demo'], { LIGA_URL: api, LIGA_CODE: code });
  await Promise.all([
    waitFor('Bridge', () => ready(bridge)),
    waitFor('плейлиста HLS', () => existsSync(join(mediaDir, 'master.m3u8'))),
    waitFor('Next.js', async () => (await fetch(web + '/events/demo-uww?feed=1', { signal: AbortSignal.timeout(60000) })).ok, 8),
    waitFor('четырёх табло с загруженными парами', async () => {
      const result = await fetch(api + '/v1/public/events/demo-uww/scoreboard/current');
      const { timing } = await result.json();
      return new Set(timing.filter(point => point.boutId).map(point => point.venueId)).size === 4;
    }),
  ]);
  console.log(`\nСтенд готов. Откройте ${api}/\nCtrl+C остановит стенд и удалит его временные данные.\n`);
} catch (error) {
  await stop(1, error.message);
}
