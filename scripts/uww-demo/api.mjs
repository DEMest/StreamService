import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const load = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const slug = 'demo-uww';
const mats = ['A', 'B', 'C', 'D'];

async function seed(db, password, code) {
  const startedAt = new Date();
  const org = await db.organization.create({ data: {
    name: 'Школа борьбы • Демо', slug, passwordHash: await load('bcrypt').hash(password, 10),
    secretaryUntil: new Date(Date.now() + 86400000),
  } });
  await db.event.create({ data: {
    id: slug, orgId: org.id, title: 'Кубок четырёх ковров', sport: 'Спортивная борьба', discipline: 'Вольная борьба',
    startsOn: startedAt, endsOn: startedAt, timeZone: 'UTC', level: 'local', city: 'Москва',
    publishedAt: startedAt, startedAt, secretaryProfile: 'greco-roman-v1', secretaryStartedAt: startedAt,
  } });
  for (const [index, mat] of mats.entries()) {
    const name = 'Ковёр ' + mat;
    const stream = await db.stream.create({ data: {
      orgId: org.id, name, slug: mat.toLowerCase(), isLive: true, feedMode: 'single',
      ingestKey: randomBytes(32).toString('hex'),
    } });
    const broadcast = await db.broadcast.create({ data: { streamId: stream.id, title: name, startedAt } });
    await db.stream.update({ where: { id: stream.id }, data: { currentBroadcastId: broadcast.id } });
    await db.venue.create({ data: {
      eventId: slug, streamId: stream.id, number: index + 1, name, arenaMatId: mat, scoreSource: 'uww',
    } });
  }
  // Никаких предзаполненных схваток или результатов. Всё приходит через Bridge.
  await db.bridgeConnection.create({ data: {
    eventId: slug, arenaEventId: 'demo', importVersion: 1,
    codeHash: createHash('sha256').update(code).digest('hex'),
    codeExpiresAt: new Date(Date.now() + 300000),
  } });
}

export async function startApi({ api, web, mediaDir, code }) {
  load('ts-node').register({ project: load.resolve('./tsconfig.json') });
  const { NestFactory } = load('@nestjs/core');
  const { AppModule } = load('./src/app.module');
  const { PrismaService } = load('./src/prisma/prisma.service');
  const { configureApi } = load('./src/common/api/configure-api');
  const app = await NestFactory.create(AppModule, { logger: ['error'], abortOnError: false });
  const db = app.get(PrismaService);
  const password = randomBytes(24).toString('hex');
  try {
    app.use(load('cookie-parser')());
    app.enableCors({ origin: web, credentials: true });
    configureApi(app);
    const router = app.getHttpAdapter().getInstance();

    // Только тестовые публичные потоки. Файлы настоящих эфиров и MediaMTX не нужны.
    router.get('/v1/public/orgs/demo-uww/streams/:stream([a-d])/live/hls/:file', async (req, res) => {
      const { stream, file } = req.params;
      if (!/^(master\.m3u8|seg-\d+\.ts)$/.test(file)) return res.sendStatus(404);
      const visible = await db.stream.findFirst({ where: { slug: stream, isPublic: true, org: { slug } } });
      if (!visible) return res.sendStatus(404);
      res.set('Cache-Control', 'no-store').sendFile(join(mediaDir, file));
    });

    router.get('/', (req, res) => {
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self' " + web);
      res.send(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Тестовая площадка • Лига Лайв</title>
        <style>body{background:#10141c;color:#f8fafc;font:17px/1.5 system-ui;max-width:620px;margin:6vh auto;padding:16px}
        h1{line-height:1.2}p{color:#cbd5e1}a,button{box-sizing:border-box;cursor:pointer;display:block;width:100%;margin:12px 0;
        text-align:left;padding:14px 18px;font:inherit;color:white;text-decoration:none;background:#253046;border:0;border-radius:12px}
        a:hover,button:hover{background:#36476a}strong{color:#fda98e}</style>
        <strong>ЛИГА ЛАЙВ · ЛОКАЛЬНЫЙ СТЕНД</strong><h1>Кубок четырёх ковров</h1>
        <p>Откройте панели в соседних вкладках. Начислите два балла красному на ковре A. На видео счёт появится с задержкой.</p>
        <a target="_blank" rel="noopener" href="http://127.0.0.1:17891/">Симулятор UWWTiming</a>
        <a target="_blank" rel="noopener" href="http://127.0.0.1:17890/">Liga Live Bridge</a>
        <form method="post" target="_blank" rel="noopener" action="/studio"><button>Студия · войти от имени тестового организатора</button></form>
        <a target="_blank" rel="noopener" href="${web}/events/${slug}?feed=1">Лента · выбрать видео</a>
        <a target="_blank" rel="noopener" href="${web}/events/${slug}?feed=score">Лента · только счёт</a>
        <a target="_blank" rel="noopener" href="${web}/events/${slug}">Страница турнира</a>
        <p>Студия заменит сессию на 127.0.0.1. Для анонимной проверки откройте ленту в приватном окне.</p></html>`);
    });
    // Локальная форма входит обычным login в одноразовую БД. Пароль остаётся в памяти.
    router.post('/studio', async (req, res) => {
      if (req.headers.host !== new URL(api).host || req.headers.origin !== api) return res.sendStatus(403);
      try {
        const response = await fetch(api + '/v1/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ login: slug, password }),
        });
        if (!response.ok) return res.sendStatus(response.status);
        res.setHeader('Set-Cookie', response.headers.getSetCookie());
        res.redirect(303, web + '/dashboard/events/' + slug + '?step=4');
      } catch {
        res.sendStatus(503);
      }
    });
    // Сначала onModuleInit. AdminService не должен пытаться восстановить демо-потоки в MediaMTX.
    await app.init();
    await seed(db, password, code);
    await app.listen(Number(new URL(api).port), '127.0.0.1');
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
