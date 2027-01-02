import 'reflect-metadata';
import { createServer } from 'node:net';
import { PublicService } from '../../src/public/public.service';
import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as cookieParser from 'cookie-parser';
import { ChatModule } from '../../src/chat/chat.module';
import { BoutCommentsController } from '../../src/event/bout-comments.controller';
import { BoutCommentsService } from '../../src/event/bout-comments.service';
import { AuthModule } from '../../src/auth/auth.module';
import { CatalogGeoService } from '../../src/catalog/catalog-geo.service';
import { CatalogService } from '../../src/catalog/catalog.service';
import { SourcesModule } from '../../src/catalog/sources.module';
import { configureApi } from '../../src/common/api/configure-api';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { S3Service } from '../../src/storage/s3.service';
import { StorageModule } from '../../src/storage/storage.module';
import { ThumbnailModule } from '../../src/thumbnail/thumbnail.module';
import { EventFeedController, GlobalBoutsController } from '../../src/event/event-feed.controller';
import { LiveEventsController } from '../../src/event/live-events.controller';
import { EventFeedService } from '../../src/event/event-feed.service';
import { EventLifecycleService } from '../../src/event/event-lifecycle.service';
import { TournamentEngagementController } from '../../src/event/tournament-engagement.controller';
import { TournamentEngagementService } from '../../src/event/tournament-engagement.service';
import { ScoreboardModule } from '../../src/event/scoreboard.module';
import { BoutHighlightsModule } from '../../src/event/bout-highlights.controller';
import { StudioScoreboardService } from '../../src/org/studio-scoreboard.service';
import type { NextFunction, Request, Response } from 'express';
import { mediaHandler, org } from './media';
import { seed, tick } from './tournament';

@Controller('v1/public')
class DemoStreamController {
  constructor(private readonly streams: PublicService) {}

  @Get('orgs/:org/streams/:stream/stream')
  stream(@Param('org') organization: string, @Param('stream') stream: string) {
    return this.streams.getStreamUrl(organization, stream);
  }
}

// Не подключаем фоновые задачи и управление MediaMTX к тестовой БД.
@Module({
  imports: [ChatModule, PrismaModule, SourcesModule, AuthModule, StorageModule, ThumbnailModule, ScoreboardModule, BoutHighlightsModule],
  controllers: [DemoStreamController, LiveEventsController, BoutCommentsController, EventFeedController, GlobalBoutsController, TournamentEngagementController],
  providers: [PublicService, BoutCommentsService, CatalogService, CatalogGeoService, EventFeedService, TournamentEngagementService, StudioScoreboardService, EventLifecycleService],
})
class DemoModule {}

async function start() {
  const url = new URL(process.env.DATABASE_URL!);
  if (!process.send || url.hostname !== '127.0.0.1' || url.pathname !== '/player_demo') {
    throw new Error('Используйте pnpm demo:start');
  }
  const app = await NestFactory.create(DemoModule, { logger: ['error'], abortOnError: false });
  // У локального стенда нет S3. Проверка и обработка фото остаются штатными.
  const storage = app.get(S3Service);
  const photos = new Map<string, Buffer>();
  storage.putObject = async (key, body) => {
    if (!key.startsWith('images/account/')) throw new Error('Стенд принимает только фото профиля');
    photos.set(key, body);
  };
  storage.getObjectBuffer = async key => {
    const data = photos.get(key);
    if (!data) throw new Error('Фото не найдено');
    return data;
  };
  storage.deleteObject = async key => { photos.delete(key); };
  const db = app.get(PrismaService);
  const archives = await seed(db, process.env.MODE === 'composite', process.env.VIEWER_PASSWORD!);
  app.use(cookieParser());
  configureApi(app);
  app.getHttpAdapter().getInstance().get('/api/v1/public/*', mediaHandler(process.env.MEDIA_DIR!, archives));
  // Только loopback-стенд с одноразовой БД. Проверяем доставку через настоящий
  // поток SSE, не запуская MediaMTX и не подменяя NotificationManager.
  const signals = new Set<Response>();
  app.use('/v1/public/live-events', (_req: Request, response: Response, next: NextFunction) => {
    signals.add(response);
    response.once('close', () => signals.delete(response));
    next();
  });
  app.getHttpAdapter().getInstance().post('/demo/live/:state', async (req: Request, res: Response) => {
    if (!process.env.VIEWER_PASSWORD || req.get('X-Demo-Password') !== process.env.VIEWER_PASSWORD) {
      return res.sendStatus(403);
    }
    const state = req.params.state;
    if (state !== 'off' && state !== 'on') return res.sendStatus(400);
    try {
      // Потеря соединения между снимками: клиент должен сам переподключиться.
      if (state === 'off') signals.forEach(response => response.destroy());
      await db.stream.updateMany({ where: { orgId: org }, data: { isLive: state === 'on' } });
      res.sendStatus(204);
    } catch {
      res.sendStatus(500);
    }
  });
  const clients = new Set<import('node:net').Socket>();
  app.getHttpServer().on('connection', (client: import('node:net').Socket) => {
    clients.add(client);
    client.once('close', () => clients.delete(client));
  });
  await app.listen(3101, '127.0.0.1');
  const studio = app.get(StudioScoreboardService);
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(db, studio); }
    catch (error) { console.error('Ошибка табло', error.message); }
    finally { busy = false; }
  }, 10000);
  const control = createServer(socket => {
    socket.once('data', async data => {
      if (data.toString() !== 'stop') return socket.end();
      clearInterval(timer);
      control.close();
      // Долгоживущий Socket.IO не должен блокировать закрытие HTTP-сервера.
      const closing = app.close();
      clients.forEach(client => client.destroy());
      await Promise.race([closing, new Promise(resolve => setTimeout(resolve, 3000))]);
      await db.$disconnect();
      socket.end('stopped', () => process.exit(0));
    });
  });
  control.listen(process.env.CONTROL, () => process.send!('ready'));
}

start().catch(error => { console.error(error.message); process.exit(1); });
