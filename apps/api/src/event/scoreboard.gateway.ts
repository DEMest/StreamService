import type { TimingDto, VenueOverlayDto } from '../bridge/bridge.dto';
import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { EVENT_ID_PATTERN } from './event-feed.dto';
import { ScoreboardService } from './scoreboard.service';

type BoutUpdate = 'bout_score' | 'bout_status';

@WebSocketGateway({ namespace: '/scoreboard', cors: { origin: '*' } })
export class ScoreboardGateway {
  @WebSocketServer() private server: Namespace;
  private readonly logger = new Logger(ScoreboardGateway.name);
  private readonly pendingUpdates = new Map<string, Promise<void>>();

  constructor(private readonly scoreboard: ScoreboardService) {}

  publishOverlay(eventId: string, settings: VenueOverlayDto) {
    this.server.to(`event:${eventId}`).emit('overlay_update', { eventId, ...settings });
  }

  publishTiming(eventId: string, point: TimingDto) {
    this.scoreboard.remember(point);
    this.server.to(`event:${eventId}`).emit('timing_update', { eventId, ...point });
  }

  async publishBridge(eventId: string, points: TimingDto[], updates: Map<string, BoutUpdate>) {
    if (!points.length && !updates.size) return;
    for (const point of points) this.scoreboard.remember(point);
    const room = `event:${eventId}`;
    if (!this.server.adapter.rooms.has(room)) return;
    try {
      const bouts = await this.scoreboard.publicBouts(eventId, [...updates.keys()]);
      // При одновременных изменениях на нескольких коврах один пакет на сокет
      // существенно дешевле, чем два отдельных сообщения на каждый ковёр.
      if (this.server.adapter.rooms.has(room + ':compact')) {
        this.server.to(room + ':compact').emit('bridge_update', { eventId, points, bouts });
      }
      if (this.server.adapter.rooms.has(room + ':classic')) {
        const classic = this.server.to(room + ':classic');
        for (const point of points) classic.emit('timing_update', { eventId, ...point });
        for (const bout of bouts) classic.emit(updates.get(bout.id), { eventId, ...bout });
      }
    } catch (error) {
      this.logger.error('Не удалось отправить обновление Bridge', error);
    }
  }

  commentsChanged(eventId: string, boutId: string) {
    // Только сигнал. Видимость записи и авторство заново проверяет HTTP API.
    try {
      this.server.to(`event:${eventId}`).emit('comments_changed', { eventId, boutId });
    } catch (error) {
      this.logger.warn('Не удалось сообщить об изменении комментариев', error);
    }
  }

  scheduleChanged(eventId: string) {
    this.server.to(`event:${eventId}`).emit('schedule_changed', { eventId });
  }

  @SubscribeMessage('join')
  async join(@ConnectedSocket() client: Socket, @MessageBody() request?: { eventId?: unknown; compact?: unknown }) {
    const eventId = request?.eventId;
    if (typeof eventId !== 'string' || !EVENT_ID_PATTERN.test(eventId)) {
      return { ok: false, code: 'INVALID_EVENT_ID' };
    }

    const attempt = Symbol();
    client.data.scoreboardJoin = attempt;
    let isPublic: boolean;
    try {
      isPublic = await this.scoreboard.isPublic(eventId);
    } catch (error) {
      this.logger.error('Не удалось проверить публикацию турнира', error);
      return { ok: false, code: 'INTERNAL_SERVER_ERROR' };
    }
    if (client.data.scoreboardJoin !== attempt || !client.connected) {
      return { ok: false, code: 'JOIN_CANCELLED' };
    }
    if (!isPublic) return { ok: false, code: 'EVENT_NOT_FOUND' };

    const room = `event:${eventId}`;
    const previousRoom = client.data.scoreboardRoom;
    // Встроенный адаптер меняет комнаты синхронно. Запоздалый результат
    // проверки публикации не должен вернуть зрителя в предыдущий турнир.
    if (previousRoom && previousRoom !== room) client.leave(previousRoom);
    const format = room + (request?.compact === true ? ':compact' : ':classic');
    if (client.data.scoreboardFormat) client.leave(client.data.scoreboardFormat);
    client.join([room, format]);
    client.data.scoreboardFormat = format;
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
        const bout = await this.scoreboard.publicBout(eventId, boutId);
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
