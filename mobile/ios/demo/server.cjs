const { randomBytes } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const bcrypt = require('bcrypt');
const cookieParser = require('cookie-parser');
const { AuthModule } = require('../../../apps/api/src/auth/auth.module');
const { configureApi } = require('../../../apps/api/src/common/api/configure-api');
const { version } = require('../../../apps/api/src/common/legal-version.json');
const { EventFeedController } = require('../../../apps/api/src/event/event-feed.controller');
const { EventFeedService } = require('../../../apps/api/src/event/event-feed.service');
const { MailService } = require('../../../apps/api/src/notify/mail.service');
const { PrismaModule } = require('../../../apps/api/src/prisma/prisma.module');
const { PrismaService } = require('../../../apps/api/src/prisma/prisma.service');
const { StorageModule } = require('../../../apps/api/src/storage/storage.module');
const { ThumbnailModule } = require('../../../apps/api/src/thumbnail/thumbnail.module');

async function seed(db, password) {
  const now = new Date();
  const shared = { emailVerifiedAt: now, consentAt: now, passwordHash: await bcrypt.hash(password, 10) };
  await db.account.create({ data: {
    ...shared, email: 'viewer@example.org', displayName: 'Зритель', consentVersion: version,
  } });
  const owner = await db.account.create({ data: {
    ...shared, email: 'owner@example.org', displayName: 'Организатор', consentVersion: 'old',
  } });
  for (const [slug, name] of [['bars', 'Барс'], ['olimp', 'Олимп']]) {
    await db.organization.create({ data: {
      slug, name, ownerAccountId: owner.id, passwordHash: await bcrypt.hash(randomBytes(24), 10),
    } });
  }
  const day = new Date(now.getTime() + 86400000);
  await db.event.create({ data: {
    org: { connect: { slug: 'bars' } }, title: 'Кубок Сибири', sport: 'Вольная борьба',
    city: 'Новосибирск', regionCode: 'RU-NVS', level: 'regional', timeZone: 'Asia/Novosibirsk',
    startsOn: day, endsOn: day, publishedAt: now,
  } });
}

async function start() {
  if (!/^postgresql:\/\/demo@localhost\/postgres\?host=\/tmp\/liga-ios\.[\w]+$/.test(process.env.DATABASE_URL)) {
    throw new Error('Используйте mobile/ios/demo/start.sh');
  }
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.SITE_URL = 'http://127.0.0.1:3102';
  const moduleRef = await Test.createTestingModule({
    imports: [PrismaModule, AuthModule, StorageModule, ThumbnailModule],
    controllers: [EventFeedController],
    providers: [EventFeedService],
  }).overrideProvider(MailService).useValue({
    canSendToRecipient: () => true,
    sendTo: async (to, subject, body) => console.log(`\n${subject} → ${to}\n${body}\n`),
  }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  app.use(cookieParser());
  configureApi(app);
  const password = randomBytes(8).toString('hex');
  await seed(app.get(PrismaService), password);
  await app.listen(3102, '127.0.0.1');
  console.log(`Лига Лайв · ${process.env.SITE_URL}/v1/public/events
Зритель: viewer@example.org
Организатор: owner@example.org
Пароль обоих аккаунтов: ${password}
Письма появятся здесь. Остановить стенд и удалить его данные — Ctrl+C.`);
}

start().catch(error => { console.error(error.message); process.exit(1); });
