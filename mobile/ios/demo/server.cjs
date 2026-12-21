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
  const moduleRef = await Test.createTestingModule({
    imports: [PrismaModule, AuthModule, StorageModule, ScoreboardModule, BoutHighlightsModule, SearchModule, ChatModule],
    providers: [StudioScoreboardService, EventLifecycleService],
  }).overrideProvider(ThumbnailService).useValue({
    getSnapshot: async key => files.get(key.split('/').at(-1)) ?? null,
  }).overrideProvider(S3Service).useValue({
    getObjectText: async key => files.get(key),
    getObjectBuffer: async key => files.get(key),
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
