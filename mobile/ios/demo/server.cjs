const { randomBytes } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const bcrypt = require('bcrypt');
const sharp = require('sharp');
const cookieParser = require('cookie-parser');
const { AuthModule } = require('../../../apps/api/src/auth/auth.module');
const { configureApi } = require('../../../apps/api/src/common/api/configure-api');
const { version } = require('../../../apps/api/src/common/legal-version.json');
const { BoutHighlightsModule } = require('../../../apps/api/src/event/bout-highlights.controller');
const { ChatModule } = require('../../../apps/api/src/chat/chat.module');
const { SearchModule } = require('../../../apps/api/src/search/search.module');
const { EventLifecycleService } = require('../../../apps/api/src/event/event-lifecycle.service');
const { ScoreboardModule } = require('../../../apps/api/src/event/scoreboard.module');
const { MailService } = require('../../../apps/api/src/notify/mail.service');
const { StudioScoreboardService } = require('../../../apps/api/src/org/studio-scoreboard.service');
const { PrismaModule } = require('../../../apps/api/src/prisma/prisma.module');
const { PrismaService } = require('../../../apps/api/src/prisma/prisma.service');
const { S3Service } = require('../../../apps/api/src/storage/s3.service');
const { StorageModule } = require('../../../apps/api/src/storage/storage.module');
const { ThumbnailService } = require('../../../apps/api/src/thumbnail/thumbnail.service');
const { installMedia } = require('./media.cjs');
const { seedTournament, tick } = require('./tournament.cjs');

async function seed(db, password, mode) {
  const now = new Date();
  const shared = { emailVerifiedAt: now, consentAt: now, passwordHash: await bcrypt.hash(password, 10) };
  await db.account.create({ data: {
    ...shared, email: 'viewer@example.org', displayName: 'Зритель', consentVersion: version, avatarPath: 'viewer',
  } });
  // Проверка загрузки и удаления фото не меняет профиль зрителя для ручного просмотра.
  await db.account.create({ data: {
    ...shared, email: 'photo@example.org', displayName: 'Фото', consentVersion: version,
  } });
  const owner = await db.account.create({ data: {
    ...shared, email: 'owner@example.org', displayName: 'Организатор', consentVersion: 'old',
  } });
  for (const [slug, name] of [['bars', 'Барс'], ['olimp', 'Олимп']]) {
    await db.organization.create({ data: {
      id: slug, slug, name, ownerAccountId: owner.id, passwordHash: await bcrypt.hash(randomBytes(24), 10),
    } });
  }
  await seedTournament(db, now, mode);
}

async function start() {
  if (!/^postgresql:\/\/demo@localhost\/postgres\?host=\/tmp\/liga-ios\.[\w]+$/.test(process.env.DATABASE_URL)) {
    throw new Error('Используйте mobile/ios/demo/start.sh');
  }
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.SITE_URL = 'http://127.0.0.1:3102';
  const [media, mode] = process.argv.slice(2);
  const files = new Map();
  for (const [key, label, background] of [
    ['volkov', 'ИВ', '#943333'], ['viewer', 'З', '#276459'], ['club', 'БАРС', '#203451'],
  ]) {
    const badge = `<svg width="200" height="200" xmlns="http://www.w3.org/2000/svg">
      <rect width="200" height="200" fill="${background}" />
      <text x="100" y="120" text-anchor="middle" fill="white" font-family="sans-serif"
        font-size="${label.length > 2 ? 52 : 70}" font-weight="bold">${label}</text>
    </svg>`;
    files.set(key, await sharp(Buffer.from(badge)).jpeg().toBuffer());
  }
  const poster = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <rect width="1280" height="720" fill="#172f40"/>
    <circle cx="993" cy="332" r="246" fill="#ed8a60"/>
    <path d="M470 621L888 252L975 337L1127 166L1280 356V720H470Z" fill="#e1eff0"/>
    <path d="M339 720L888 252L780 450L945 374L1127 166L1053 370L1218 307L1280 411V720Z" fill="#5b889b"/>
    <path d="M0 578L380 515L491 560L787 474L884 534L1280 338V720H0Z" fill="#234c61"/>
    <path d="M0 609L352 570L657 659L978 516L1280 600V720H0Z" fill="#122636"/>
    <g fill="#ffffff" font-family="sans-serif" font-weight="bold">
      <text x="68" y="278" font-size="136">КУБОК</text>
      <text x="68" y="407" font-size="136">СИБИРИ</text>
      <text x="76" y="484" font-size="36" letter-spacing="4">ВОЛЬНАЯ БОРЬБА</text>
    </g>
  </svg>`;
  files.set('cup-poster', await sharp(Buffer.from(poster)).jpeg().toBuffer());
  const moduleRef = await Test.createTestingModule({
    imports: [PrismaModule, AuthModule, StorageModule, ScoreboardModule, BoutHighlightsModule, SearchModule, ChatModule],
    providers: [StudioScoreboardService, EventLifecycleService],
  }).overrideProvider(ThumbnailService).useValue({
    getSnapshot: async key => files.get(key.split('/').at(-1)) ?? null,
  }).overrideProvider(S3Service).useValue({
    getObjectText: async key => files.get(key),
    getObjectBuffer: async key => files.get(key),
    putObject: async (key, bytes) => { files.set(key, bytes); },
    deleteObject: async key => { files.delete(key); },
  }).overrideProvider(MailService).useValue({
    canSendToRecipient: () => true,
    send: async () => {},
    sendTo: async (to, subject, body) => console.log(`\n${subject} → ${to}\n${body}\n`),
  }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  app.use(cookieParser());
  // Только по флагу тестового стенда. Задерживаются реальные запросы, включая фрагменты HLS.
  if (process.env.LIGA_NETWORK_TEST === '1') {
    let resumeAt = 0;
    app.use((req, res, next) => {
      if (req.method === 'POST' && req.url === '/test/outage' && !req.headers.origin) {
        const seconds = Number(req.headers['x-demo-outage']);
        if (![16, 25].includes(seconds)) return res.sendStatus(400);
        resumeAt = Date.now() + seconds * 1000;
        return res.sendStatus(204);
      }
      const delay = resumeAt - Date.now();
      if (delay <= 0) return next();
      const timer = setTimeout(next, delay);
      res.once('close', () => clearTimeout(timer));
    });
  }
  // В рабочем окружении nginx снимает /api у ссылок на медиа.
  app.use((req, _, next) => {
    req.url = req.url.replace(/^\/api\/v1\//, '/v1/');
    next();
  });
  configureApi(app);
  installMedia(app.getHttpAdapter().getInstance(), media, files);
  const password = randomBytes(8).toString('hex');
  const db = app.get(PrismaService);
  const studio = app.get(StudioScoreboardService);
  await seed(db, password, mode);
  await app.listen(3102, '127.0.0.1');
  async function updateScores() {
    try { await tick(db, studio); }
    catch (error) { console.error('Ошибка табло', error.message); }
    setTimeout(updateScores, 10000);
  }
  setTimeout(updateScores, 10000);
  console.log(`Лига Лайв · ${process.env.SITE_URL}/v1/public/events
Зритель: viewer@example.org
Организатор: owner@example.org
Пароль обоих аккаунтов: ${password}
Письма появятся здесь. Остановить стенд и удалить его данные — Ctrl+C.`);
}

start().catch(error => { console.error(error.message); process.exit(1); });
