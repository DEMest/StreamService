import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { EVENT_ID_PATTERN } from './scoreboard.dto';
import { ScoreboardService } from './scoreboard.service';

type BoutUpdate = 'bout_score' | 'bout_status';

@WebSocketGateway({ namespace: '/scoreboard', cors: { origin: '*' } })
export class ScoreboardGateway {
  @WebSocketServer() private server: Namespace;
  private readonly logger = new Logger(ScoreboardGateway.name);
  private readonly pendingUpdates = new Map<string, Promise<void>>();

  constructor(private readonly scoreboard: ScoreboardService) {}

  @SubscribeMessage('join')
  async join(@ConnectedSocket() client: Socket, @MessageBody() request?: { eventId?: unknown }) {
    const eventId = request?.eventId;
    if (typeof eventId !== 'string' || !EVENT_ID_PATTERN.test(eventId)) {
      return { ok: false, code: 'INVALID_EVENT_ID' };
    }

    const attempt = Symbol();
    client.data.scoreboardJoin = attempt;
    let published: boolean;
    try {
      published = await this.scoreboard.isPublished(eventId);
    } catch (error) {
      this.logger.error('Не удалось проверить публикацию турнира', error);
      return { ok: false, code: 'INTERNAL_SERVER_ERROR' };
    }
    if (client.data.scoreboardJoin !== attempt || !client.connected) {
      return { ok: false, code: 'JOIN_CANCELLED' };
    }
    if (!published) return { ok: false, code: 'EVENT_NOT_FOUND' };

    const room = `event:${eventId}`;
    const previousRoom = client.data.scoreboardRoom;
    // Встроенный адаптер меняет комнаты синхронно. Запоздалый результат
    // проверки публикации не должен вернуть зрителя в предыдущий турнир.
    if (previousRoom && previousRoom !== room) client.leave(previousRoom);
    client.join(room);
    client.data.scoreboardRoom = room;
    return { ok: true };
  }

  /** Вызывается после коммита изменения схватки из «Студии» или интеграции табло. */
  async publishBoutUpdate(eventId: string, boutId: string, update: BoutUpdate): Promise<void> {
    const room = `event:${eventId}`;
    if (!this.server.adapter.rooms.has(room)) return;

    // Два чтения одной схватки не должны отправить более старый счёт после нового.
    const pending = (this.pendingUpdates.get(boutId) ?? Promise.resolve())
      .then(async () => {
        const bout = await this.scoreboard.publishedBout(eventId, boutId);
        if (bout) this.server.to(room).emit(update, { eventId, ...bout });
      })
      .catch((error) => this.logger.error('Не удалось отправить обновление табло', error))
      .finally(() => {
        if (this.pendingUpdates.get(boutId) === pending) this.pendingUpdates.delete(boutId);
      });
    this.pendingUpdates.set(boutId, pending);
    await pending;
  }
}
