import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { SessionAccessService } from '../auth/session-access.service';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import {
  bearerFromAuthorization,
  extractSocketAccessToken,
  isJwtCompact,
} from '../auth/access-token';
import type { JwtPayload } from '../auth/auth.service';
import { ChatService, chatRoomKey } from './chat.service';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';

/**
 * Ключ комнаты stream:<streamId> или event:<eventId> проверяется в handleJoin и
 * стабилен на весь сеанс сокета (переключение стрима — только при повторном
 * `join` от клиента, не автоматически).
 *
 * Токен на connect необязателен: публичный чат смотрят без входа. Если
 * клиент передал access JWT (`handshake.auth.token` или Authorization),
 * кладём payload в `socket.data.user` и шлём `auth` (NFR-34).
 *
 * Проверка JWT — в socket.io middleware (`afterInit`), а не в async
 * handleConnection: Nest/Socket.IO не ждут его завершения, и join мог бы
 * прийти до заполнения `socket.data.user`.
 *
 * Cookie в handshake не читаем при `cors.origin: '*'` — иначе cross-site
 * WebSocket hijacking. Не добавлять без белого списка Origin.
 */
@WebSocketGateway({ cors: { origin: '*' }, namespace: '/chat' })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(ChatGateway.name);
  // Чат общий для турнира, а доступ и статистика по-прежнему относятся к потоку.
  private readonly eventSockets = new Map<string, Set<Socket>>();
  private readonly socketRoom = new Map<string, string>();
  // socketId → streamId (для writeMessage)
  private readonly socketStreamId = new Map<string, string>();
  // socketId → orgSlug (для broadcastChatEnabled/Cleared по orgSlug)
  private readonly socketOrg = new Map<string, string>();
  private readonly roomViewers = new Map<string, number>(); // room → count
  // Растёт на каждом отзыве доступа (accessChanged с revoke) — см. handleJoin.
  private accessEpoch = 0;

  constructor(
    private chat: ChatService,
    private jwt: JwtService,
    private readonly sessions: SessionAccessService,
  ) {}

  afterInit(server: Server) {
    this.logger.log('Chat WebSocket gateway initialized');
    // При namespace: '/chat' Nest отдаёт Namespace; у него тот же `.use()`.
    server.use(async (socket, next) => {
      try {
        await this.authenticateSocket(socket);
        next();
      } catch (err) {
        // verify ловится внутри; сюда — сбой DI/рантайма. Не рвём чат,
        // но помечаем invalid, чтобы клиент не считал себя авторизованным.
        this.logger.warn(`Chat auth middleware error: ${err}`);
        delete socket.data.user;
        socket.data.authFailure = 'invalid';
        next();
      }
    });
  }

  handleConnection(client: Socket) {
    this.logger.log(`Socket connected: ${client.id}`);
    this.emitAuthState(client);
    if (client.data.user) {
      // Каждая реплика проверяет сессию перед обработкой события. После отзыва
      // подключение остаётся гостевым, права из handshake больше не действуют.
      client.use(async (_packet, next) => {
        if (client.data.user) {
          await this.authenticateSocket(client);
          if (!client.data.user) this.emitAuthState(client);
        }
        next();
      });
    }
  }

  /** Access JWT до событий; битый/expired → аноним + `authFailure` для сигнала `auth`. */
  async authenticateSocket(client: Socket): Promise<void> {
    // Битая попытка auth → invalid, не молчаливый аноним.
    const rawAuth = client.handshake.auth?.token;
    if (typeof rawAuth === 'string' && rawAuth.trim() && !isJwtCompact(rawAuth.trim())) {
      delete client.data.user;
      client.data.authFailure = 'invalid';
      return;
    }
    const rawHeader = client.handshake.headers?.authorization;
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (
      typeof header === 'string' &&
      /^Bearer\b/i.test(header.trim()) &&
      !bearerFromAuthorization(header)
    ) {
      delete client.data.user;
      client.data.authFailure = 'invalid';
      return;
    }

    const token = extractSocketAccessToken(client.handshake);
    if (!token) return;
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token);
      if (payload.type === 'refresh') {
        delete client.data.user;
        client.data.authFailure = 'invalid';
        return;
      }
      await this.sessions.check(payload);
      client.data.user = payload;
      delete client.data.authFailure;
    } catch (err) {
      const reason =
        err && typeof err === 'object' && (err as { name?: string }).name === 'TokenExpiredError'
          ? 'expired'
          : 'invalid';
      this.logger.debug(`Chat socket auth failed (${reason}): ${err}`);
      delete client.data.user;
      client.data.authFailure = reason;
    }
  }

  private emitAuthState(client: Socket) {
    const user = client.data.user as JwtPayload | undefined;
    if (user) {
      client.emit('auth', {
        authenticated: true,
        sub: user.sub,
        role: user.role,
        orgId: user.orgId ?? null,
        orgSlug: user.orgSlug ?? null,
      });
      return;
    }
    const reason = client.data.authFailure as 'expired' | 'invalid' | undefined;
    if (!reason) return; // токена не было — молча аноним
    client.emit('auth', { authenticated: false, reason });
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Socket disconnected: ${client.id}`);
    this.leaveRoom(client);
  }

  private leaveRoom(client: Socket) {
    const room = this.socketRoom.get(client.id);
    const streamId = this.socketStreamId.get(client.id);
    if (streamId && client.data.chatEventId) {
      const sockets = this.eventSockets.get(streamId);
      sockets?.delete(client);
      if (!sockets?.size) this.eventSockets.delete(streamId);
      delete client.data.chatEventId;
    }
    this.socketStreamId.delete(client.id);
    this.socketOrg.delete(client.id);
    if (!room) return;
    this.socketRoom.delete(client.id);
    const prev = this.roomViewers.get(room) ?? 0;
    const count = Math.max(0, prev - 1);
    if (count > 0) this.roomViewers.set(room, count);
    else this.roomViewers.delete(room);
    client.to(room).emit('viewers', count);
  }

  @SubscribeMessage('join')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orgSlug: string; streamSlug?: string; key?: string; eventId?: string },
  ) {
    if (!data?.orgSlug || typeof data.orgSlug !== 'string') return;
    const { eventId } = data;
    if (eventId !== undefined && (typeof eventId !== 'string' || !EVENT_ID_PATTERN.test(eventId))) {
      client.emit('error', { message: 'Stream not found' });
      return;
    }

    // Второй join на том же сокете может закончиться раньше первого.
    const attempt = Symbol('join');
    client.data.chatJoin = attempt;
    const isCurrent = () => !client.disconnected && client.data.chatJoin === attempt;

    // Проверка ключа — запрос в БД. Если за это время организация закрыла
    // стрим или сменила ссылку, сокет со старым ключом вошёл бы в только что
    // опустошённую комнату. Поэтому перепроверяем, пока отзывов за время
    // запроса не было; дальше до client.join всё синхронно.
    let streamId: string | null;
    let epoch: number;
    do {
      epoch = this.accessEpoch;
      streamId = await this.chat.resolveStreamId(data.orgSlug, data.streamSlug, data.key, eventId);
      if (!isCurrent()) return;
    } while (streamId && epoch !== this.accessEpoch);
    if (!streamId) {
      client.emit('error', { message: 'Stream not found' });
      return;
    }
    const room = eventId ? `event:${eventId}` : chatRoomKey(streamId);

    // Если socket уже был в другой комнате (переключение между Stream'ами
    // одной орги в SPA), сначала покидаем её и декрементим viewer-count там.
    const prevRoom = this.socketRoom.get(client.id);
    const alreadyJoined = prevRoom === room && this.socketStreamId.get(client.id) === streamId;
    if (prevRoom && !alreadyJoined) {
      client.leave(prevRoom);
      this.leaveRoom(client);
    }

    client.join(room);
    if (eventId) {
      const sockets = this.eventSockets.get(streamId) ?? new Set<Socket>();
      sockets.add(client);
      this.eventSockets.set(streamId, sockets);
      client.data.chatEventId = eventId;
    }
    this.socketRoom.set(client.id, room);
    this.socketStreamId.set(client.id, streamId);
    this.socketOrg.set(client.id, data.orgSlug);

    let count = this.roomViewers.get(room) ?? 0;
    if (!alreadyJoined) {
      count += 1;
      this.roomViewers.set(room, count);
    }
    client.emit('viewers', count);
    client.to(room).emit('viewers', count);

    let history;
    try {
      history = await this.chat.listMessages(streamId, eventId);
    } catch (err) {
      this.logger.error(`Failed to load history for ${data.orgSlug}/${data.streamSlug ?? ''}: ${err}`);
    }
    // Пока читали историю, доступ могли отозвать даже без смены сокета.
    if (!isCurrent() || this.socketRoom.get(client.id) !== room) return;
    client.emit('history', history?.messages ?? []);
    if (history) {
      client.emit('chat_ttl', history.ttlMinutes);
      client.emit('chat_enabled', history.chatEnabled);
    }
  }

  @SubscribeMessage('message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { nickname: string; content: string },
  ) {
    const streamId = this.socketStreamId.get(client.id);
    const room = this.socketRoom.get(client.id);
    const orgSlug = this.socketOrg.get(client.id);
    if (!streamId || !room || !orgSlug) return;
    if (!data?.nickname?.trim() || !data?.content?.trim()) return;

    try {
      const message = await this.chat.writeMessage(
        streamId,
        data.nickname.trim(),
        data.content.trim(),
        client.data.chatEventId,
      );
      if (message) {
        client.to(room).emit('message', message);
        if (this.socketRoom.get(client.id) === room) client.emit('message', message);
      } else {
        const enabled = await this.chat.isChatEnabled(orgSlug);
        if (!enabled && this.socketRoom.get(client.id) === room) client.emit('chat_enabled', false);
      }
    } catch (err) {
      this.logger.error(`Failed to save message for socket ${client.id}: ${err}`);
    }
  }

  /**
   * Широковещание chatEnabled на все rooms орги. chatEnabled — пока
   * org-level настройка, поэтому матчим все актуальные rooms где есть
   * зрители этой орги.
   */
  /**
   * Сколько зрителей сейчас на странице просмотра этого Stream'а.
   *
   * Считаем по сокетам чата, а НЕ по запросам HLS: edge-nginx микро-кэширует
   * `.ts`/`.m3u8` с ключом `$uri|$arg_key` без учёта клиента, поэтому до API
   * доходит один запрос на всю аудиторию, и счётчик по нему всегда показывал
   * бы единицу. Сокет же открывает каждый зритель персонально.
   */
  getViewers(streamId: string): number {
    return (this.roomViewers.get(chatRoomKey(streamId)) ?? 0) + (this.eventSockets.get(streamId)?.size ?? 0);
  }

  /**
   * Режим доступа Stream'а сменился (публичный ↔ приватный, новый ключ).
   *
   * Всем в комнате уходит `access_changed` — страница просмотра перезапрашивает
   * доступ и адрес эфира: стрим, ставший публичным, переключается на обычный
   * адрес без перезагрузки, а закрытый показывает заглушку и глушит плеер.
   *
   * `revoke` — доступ сузился: старой ссылкой больше не войти. Тогда комнату
   * ещё и опустошаем, иначе отрезанные зрители продолжали бы читать чат и
   * висеть в счётчике, который организация видит в студии. Те, у кого есть
   * новая ссылка, войдут заново со своим ключом.
   */
  accessChanged(streamId: string, revoke: boolean) {
    const room = chatRoomKey(streamId);
    this.server.to(room).emit('access_changed');
    for (const client of this.eventSockets.get(streamId) ?? []) {
      client.emit('access_changed');
      if (revoke) {
        client.leave(this.socketRoom.get(client.id)!);
        this.leaveRoom(client);
      }
    }
    if (!revoke) return;

    this.accessEpoch += 1;
    this.server.in(room).socketsLeave(room);
    for (const [socketId, socketRoom] of this.socketRoom.entries()) {
      if (socketRoom !== room) continue;
      this.socketRoom.delete(socketId);
      this.socketStreamId.delete(socketId);
      this.socketOrg.delete(socketId);
    }
    this.roomViewers.delete(room);
  }

  broadcastChatEnabled(orgSlug: string, enabled: boolean) {
    for (const room of this.roomsForOrg(orgSlug)) {
      this.server.to(room).emit('chat_enabled', enabled);
    }
  }

  broadcastEventChatCleared(eventId: string) {
    this.server.to(`event:${eventId}`).emit('chat_cleared');
  }

  broadcastChatCleared(orgSlug: string, streamId?: string) {
    if (streamId) {
      this.server.to(chatRoomKey(streamId)).emit('chat_cleared');
      return;
    }
    for (const room of this.roomsForOrg(orgSlug)) {
      this.server.to(room).emit('chat_cleared');
    }
  }

  /**
   * Все комнаты каналов и турниров, где есть хотя бы один зритель этой организации.
   */
  private roomsForOrg(orgSlug: string): string[] {
    const rooms = new Set<string>();
    for (const [socketId, sOrg] of this.socketOrg.entries()) {
      if (sOrg !== orgSlug) continue;
      const room = this.socketRoom.get(socketId);
      if (room) rooms.add(room);
    }
    return Array.from(rooms);
  }
}
