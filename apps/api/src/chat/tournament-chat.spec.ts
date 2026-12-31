import { SessionAccessService } from '../auth/session-access.service';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { io, Socket } from 'socket.io-client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('Чат турнира через Socket.IO', () => {
  const schema = `chat_${randomUUID().replaceAll('-', '')}`;
  const sockets: Socket[] = [];
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let streamId: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test-chat' })],
      providers: [SessionAccessService, AccountSessionsService, ChatService, ChatGateway, { provide: PrismaService, useValue: prisma }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    const org = await prisma.organization.create({ data: { slug: 'club', name: 'Школа', passwordHash: 'test' } });
    const channels = await Promise.all(['one', 'two', 'private', 'unrelated'].map(slug =>
      prisma.stream.create({ data: {
        slug, name: slug, orgId: org.id, isLive: true, isPublic: slug !== 'private', ingestKey: randomUUID(),
      } })));
    streamId = channels[1].id;
    for (const id of ['cup', 'another', 'draft', 'finished']) {
      await prisma.event.create({ data: {
        id, title: id, sport: 'Борьба', level: 'local', orgId: org.id,
        startedAt: new Date(), publishedAt: id === 'draft' ? null : new Date(),
        endedAt: id === 'finished' ? new Date() : null,
        venues: { create: channels.slice(0, id === 'cup' ? 3 : id === 'finished' ? 2 : 1)
          .map(({ id: source }, index) => ({ number: index + 1, streamId: source })) },
      } });
    }
    const other = await prisma.organization.create({ data: { slug: 'other', name: 'Клуб', passwordHash: 'test' } });
    await prisma.event.create({ data: {
      id: 'foreign', title: 'Чужой турнир', sport: 'Борьба', level: 'local', orgId: other.id,
      startedAt: new Date(), publishedAt: new Date(), venues: { create: { number: 1, streamId } },
    } });
  });

  afterAll(async () => {
    sockets.forEach(socket => socket.disconnect());
    await app?.close();
    if (prisma) {
      try { await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await prisma.$disconnect(); }
    }
  });

  function join(streamSlug: string, eventId?: string) {
    const socket = io(baseUrl + '/chat', { forceNew: true, transports: ['websocket'] });
    sockets.push(socket);
    const history = new Promise<unknown[]>((resolve, reject) => {
      socket.once('history', resolve);
      socket.once('error', reject);
    });
    socket.emit('join', { streamSlug, eventId, orgSlug: 'club' });
    return { socket, history };
  }

  it('показывает сообщение на втором потоке и в истории, изолирует турнир от других комнат', async () => {
    const first = join('one', 'cup');
    const second = join('two', 'cup');
    await Promise.all([first.history, second.history]);
    const received = new Promise(resolve => second.socket.once('message', resolve));
    const message = { nickname: 'Зритель', content: 'Вижу оба ковра' };
    first.socket.emit('message', message);
    await expect(received).resolves.toMatchObject(message);
    await expect(join('two', 'cup').history).resolves.toMatchObject([message]);
    await expect(join('one', 'another').history).resolves.toEqual([]);
    await expect(join('one').history).resolves.toEqual([]);
    await expect(app.get(ChatService).clearMessagesByStream(streamId)).resolves.toMatchObject({ deleted: 1 });
    await expect(join('two', 'cup').history).resolves.toEqual([]);
  });

  it('проверяет владельца турнира и срок хранения при записи и чтении', async () => {
    const chat = app.get(ChatService);
    await expect(chat.writeMessage(streamId, 'Тест', 'Чужое', 'foreign')).resolves.toBeNull();
    const data = { nickname: 'Тест', eventId: 'finished', content: 'Свежее' };
    await prisma.chatMessage.createMany({ data: [
      data, { ...data, content: 'Устаревшее', createdAt: new Date(Date.now() - 181 * 60_000) },
    ] });
    await chat.cleanupOldMessages();
    expect(await prisma.chatMessage.findMany({ where: { eventId: 'finished' } })).toMatchObject([data]);
    await expect(chat.listMessages(streamId, 'finished')).resolves.toMatchObject({ messages: [], chatEnabled: false });
    await expect(chat.writeMessage(streamId, 'Тест', 'После окончания', 'finished')).resolves.toBeNull();
  });

  it.each([['unrelated', 'cup'], ['private', 'cup'], ['one', 'draft'], ['one', 'finished'],
    ['two', 'another'], ['two', 'foreign']])(
    'отклоняет недоступную связку канала %s с турниром %s', async (stream, event) => {
      await expect(join(stream, event).history).rejects.toMatchObject({ message: 'Stream not found' });
    },
  );
});
