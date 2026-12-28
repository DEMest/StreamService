import { SessionAccessService } from '../auth/session-access.service';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

/**
 * Lightweight Socket-like stub. Записывает все emit'ы, join'ы и to(room).emit'ы
 * в массивы, чтобы тесты могли проверить что отправили клиенту и в какую комнату.
 */
function makeSocket(
  id: string,
  opts: { auth?: Record<string, unknown>; authorization?: string } = {},
) {
  const emitted: { event: string; payload: any }[] = [];
  const joinedRooms: string[] = [];
  const toEmits: { room: string; event: string; payload: any }[] = [];
  return {
    id,
    data: {} as Record<string, unknown>,
    use: jest.fn(),
    handshake: {
      auth: opts.auth ?? {},
      headers: opts.authorization ? { authorization: opts.authorization } : {},
    },
    disconnected: false,
    disconnect: jest.fn(),
    join: jest.fn((room: string) => {
      joinedRooms.push(room);
    }),
    leave: jest.fn((room: string) => {
      const idx = joinedRooms.indexOf(room);
      if (idx !== -1) joinedRooms.splice(idx, 1);
    }),
    emit: jest.fn((event: string, payload: any) => {
      emitted.push({ event, payload });
    }),
    to: jest.fn((room: string) => ({
      emit: jest.fn((event: string, payload: any) => {
        toEmits.push({ room, event, payload });
      }),
    })),
    _emitted: emitted,
    _joinedRooms: joinedRooms,
    _toEmits: toEmits,
  };
}

describe('ChatGateway — per-Stream rooms', () => {
  let gateway: ChatGateway;
  let chat: {
    resolveStreamId: jest.Mock;
    writeMessage: jest.Mock;
    listMessages: jest.Mock;
    isChatEnabled: jest.Mock;
  };
  let jwt: { verifyAsync: jest.Mock };

  beforeEach(async () => {
    chat = {
      resolveStreamId: jest.fn(),
      writeMessage: jest.fn(),
      listMessages: jest
        .fn()
        .mockResolvedValue({ messages: [], ttlMinutes: 180, chatEnabled: true }),
      isChatEnabled: jest.fn().mockResolvedValue(true),
    };
    jwt = { verifyAsync: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        { provide: SessionAccessService, useValue: { check: jest.fn() } },
        ChatGateway,
        { provide: ChatService, useValue: chat },
        { provide: JwtService, useValue: jwt },
      ],
    }).compile();
    gateway = module.get(ChatGateway);
    gateway.server = {
      to: jest.fn((_room: string) => ({ emit: jest.fn() })),
    } as any;
  });

  describe('authenticateSocket — optional Bearer (middleware)', () => {
    async function connect(sock: ReturnType<typeof makeSocket>) {
      await gateway.authenticateSocket(sock as any);
      gateway.handleConnection(sock as any);
    }

    it('без токена оставляет сокет анонимным и не шлёт auth', async () => {
      const sock = makeSocket('anon');
      await connect(sock);
      expect(sock.data.user).toBeUndefined();
      expect(sock._emitted.find((e) => e.event === 'auth')).toBeUndefined();
      expect(sock.disconnect).not.toHaveBeenCalled();
    });

    it('валидный auth.token кладёт user и шлёт auth', async () => {
      jwt.verifyAsync.mockResolvedValue({
        sub: 'u1', role: 'org_admin', type: 'access', orgId: 'org-1', orgSlug: 'club',
      });
      const sock = makeSocket('authed', { auth: { token: 'access.jwt.tok' } });
      await connect(sock);
      expect(jwt.verifyAsync).toHaveBeenCalledWith('access.jwt.tok');
      expect(sock.data.user).toMatchObject({ sub: 'u1', role: 'org_admin' });
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: true,
        sub: 'u1',
        role: 'org_admin',
        orgId: 'org-1',
        orgSlug: 'club',
      });
    });

    it('битый токен — аноним + auth authenticated:false reason=invalid', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('bad'));
      const sock = makeSocket('bad', { authorization: 'Bearer nope.nope.nope' });
      await connect(sock);
      expect(sock.data.user).toBeUndefined();
      expect(sock.disconnect).not.toHaveBeenCalled();
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: false,
        reason: 'invalid',
      });
    });

    it('auth.token не JWT compact — invalid без verify', async () => {
      const sock = makeSocket('shape', { auth: { token: 'not-a-jwt' } });
      await connect(sock);
      expect(jwt.verifyAsync).not.toHaveBeenCalled();
      expect(sock.data.user).toBeUndefined();
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: false,
        reason: 'invalid',
      });
    });

    it('Bearer с хвостом — invalid без verify', async () => {
      const sock = makeSocket('tail', { authorization: 'Bearer aaa.bbb.ccc extra' });
      await connect(sock);
      expect(jwt.verifyAsync).not.toHaveBeenCalled();
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: false,
        reason: 'invalid',
      });
    });

    it('протухший токен — reason=expired', async () => {
      const err = Object.assign(new Error('jwt expired'), { name: 'TokenExpiredError' });
      jwt.verifyAsync.mockRejectedValue(err);
      const sock = makeSocket('exp', { auth: { token: 'old.old.old' } });
      await connect(sock);
      expect(sock.data.user).toBeUndefined();
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: false,
        reason: 'expired',
      });
    });

    it('refresh-токен не становится user', async () => {
      jwt.verifyAsync.mockResolvedValue({
        sub: 'u1', role: 'org_admin', type: 'refresh',
      });
      const sock = makeSocket('ref', { auth: { token: 'refresh.jwt.tok' } });
      await connect(sock);
      expect(sock.data.user).toBeUndefined();
      expect(sock._emitted.find((e) => e.event === 'auth')?.payload).toEqual({
        authenticated: false,
        reason: 'invalid',
      });
    });

    it('afterInit вешает middleware, которое заполняет user до connection', async () => {
      const middlewares: Array<(socket: any, next: (err?: any) => void) => void> = [];
      const ns = {
        use: jest.fn((fn: (socket: any, next: (err?: any) => void) => void) => {
          middlewares.push(fn);
        }),
      };
      jwt.verifyAsync.mockResolvedValue({
        sub: 'u1', role: 'superadmin', type: 'access',
      });
      gateway.afterInit(ns as any);
      expect(middlewares).toHaveLength(1);

      const sock = makeSocket('mw', { auth: { token: 't.t.t' } });
      await new Promise<void>((resolve, reject) => {
        middlewares[0](sock, (err?: any) => (err ? reject(err) : resolve()));
      });
      expect(sock.data.user).toMatchObject({ sub: 'u1' });
      // События ещё не эмитятся из middleware — только в handleConnection.
      expect(sock._emitted.find((e) => e.event === 'auth')).toBeUndefined();
    });
  });

  describe('handleJoin — room key derived from resolved streamId', () => {
    it('resolves stream → room "stream:<streamId>"', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      const sock = makeSocket('s1');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      expect(sock._joinedRooms).toEqual(['stream:sA']);
    });

    it('omitted streamSlug → resolveStreamId receives undefined and joins default Stream', async () => {
      chat.resolveStreamId.mockResolvedValue('sDefault');
      const sock = makeSocket('s3');
      await gateway.handleJoin(sock as any, { orgSlug: 'club' });
      expect(chat.resolveStreamId).toHaveBeenCalledWith('club', undefined, undefined, undefined);
      expect(sock._joinedRooms).toEqual(['stream:sDefault']);
    });

    it('ключ приватной ссылки уходит в resolveStreamId', async () => {
      chat.resolveStreamId.mockResolvedValue('sPriv');
      const sock = makeSocket('s3k');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a', key: 'k1' });
      expect(chat.resolveStreamId).toHaveBeenCalledWith('club', 'mat-a', 'k1', undefined);
      expect(sock._joinedRooms).toEqual(['stream:sPriv']);
    });

    it('streamId=null (org/stream not found) → emits error and does NOT join', async () => {
      chat.resolveStreamId.mockResolvedValue(null);
      const sock = makeSocket('s4');
      await gateway.handleJoin(sock as any, { orgSlug: 'nope', streamSlug: 'x' });
      expect(sock._joinedRooms).toEqual([]);
      expect(sock._emitted.find((e) => e.event === 'error')).toBeTruthy();
    });

    it('не учитывает отключившегося зрителя после медленной проверки доступа', async () => {
      const sock = makeSocket('closed');
      chat.resolveStreamId.mockResolvedValue('sA');
      const joining = gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'a' });
      sock.disconnected = true;
      gateway.handleDisconnect(sock as any);
      await joining;

      expect(gateway.getViewers('sA')).toBe(0);
      expect(sock.join).not.toHaveBeenCalled();
      expect(chat.listMessages).not.toHaveBeenCalled();
    });

    it('поздний ответ проверки предыдущего ковра не меняет комнату', async () => {
      const sock = makeSocket('switch');
      let finishFirst!: (id: string) => void;
      chat.resolveStreamId
        .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
        .mockResolvedValueOnce('sB');
      const first = gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'a' });
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'b' });
      finishFirst('sA');
      await first;

      expect(sock._joinedRooms).toEqual(['stream:sB']);
      expect(gateway.getViewers('sA')).toBe(0);
    });

    it('two clients on same Stream SHARE its room', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      const a = makeSocket('a1');
      const b = makeSocket('b1');
      await gateway.handleJoin(a as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      await gateway.handleJoin(b as any, { orgSlug: 'club', streamSlug: 'mat-a' });

      expect(a._joinedRooms).toEqual(['stream:sA']);
      expect(b._joinedRooms).toEqual(['stream:sA']);

      // Viewer count в room растёт совместно: a видит 1, b видит 2.
      const aViewers = a._emitted.filter((e) => e.event === 'viewers');
      const bViewers = b._emitted.filter((e) => e.event === 'viewers');
      expect(aViewers[aViewers.length - 1].payload).toBe(1);
      expect(bViewers[bViewers.length - 1].payload).toBe(2);
    });

    it('switching Streams in same SPA session: leaves prev room and decrements its viewers', async () => {
      // c1 заходит на Stream A.
      chat.resolveStreamId.mockResolvedValueOnce('sA');
      const c1 = makeSocket('c1');
      await gateway.handleJoin(c1 as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      // ...затем тот же сокет (SPA-навигация) переключается на Stream B.
      chat.resolveStreamId.mockResolvedValueOnce('sB');
      await gateway.handleJoin(c1 as any, { orgSlug: 'club', streamSlug: 'mat-b' });

      // c1 покинул stream:sA → последний broadcast "viewers=0" в stream:sA
      // (после join первый broadcast был "viewers=1" — берём именно последний).
      const sAViewerBroadcasts = c1._toEmits.filter(
        (e) => e.room === 'stream:sA' && e.event === 'viewers',
      );
      expect(sAViewerBroadcasts[sAViewerBroadcasts.length - 1]?.payload).toBe(0);
      // И теперь только в stream:sB.
      expect(c1._joinedRooms).toEqual(['stream:sB']);
    });
  });

  describe('handleMessage — посылает в room текущего стрима', () => {
    it('собирает два потока турнира в одном чате, разделяет турниры и считает зрителей по потокам', async () => {
      const a = makeSocket('alice');
      const b = makeSocket('bob');
      const other = makeSocket('other');
      chat.resolveStreamId.mockResolvedValueOnce('sA').mockResolvedValueOnce('sB').mockResolvedValueOnce('sA');
      const join = { orgSlug: 'club', streamSlug: 'a', eventId: 'cup' };
      await gateway.handleJoin(a as any, join);
      await gateway.handleJoin(b as any, { ...join, streamSlug: 'b' });
      await gateway.handleJoin(other as any, { ...join, eventId: 'another' });
      chat.writeMessage.mockResolvedValueOnce({ id: 'm', nickname: 'Илья', content: 'Привет' });
      await gateway.handleMessage(a as any, { nickname: 'Илья', content: 'Привет' });
      const room = a._toEmits.find(e => e.event === 'message')?.room;
      expect(b._joinedRooms).toContain(room);
      expect(other._joinedRooms).not.toContain(room);
      expect(gateway.getViewers('sA')).toBe(2);
      expect(gateway.getViewers('sB')).toBe(1);
      gateway.handleDisconnect(a as any);
      expect(gateway.getViewers('sA')).toBe(1);
    });

    it('two clients on same Stream see each others messages', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      const a = makeSocket('alice');
      const b = makeSocket('bob');
      await gateway.handleJoin(a as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      await gateway.handleJoin(b as any, { orgSlug: 'club', streamSlug: 'mat-a' });

      chat.writeMessage.mockResolvedValueOnce({
        id: 'm1', nickname: 'Alice', content: 'hi stream', createdAt: new Date(),
      });

      await gateway.handleMessage(a as any, { nickname: 'Alice', content: 'hi stream' });

      // a получил свой message локально.
      expect(a._emitted.find((e) => e.event === 'message')?.payload.content).toBe('hi stream');
      // Broadcast пошёл в room стрима → b его получит (через socket.io to(room).emit).
      const broadcast = a._toEmits.find((e) => e.event === 'message');
      expect(broadcast?.room).toBe('stream:sA');
      expect(chat.writeMessage).toHaveBeenCalledWith('sA', 'Alice', 'hi stream', undefined);
    });

    it('different Streams are isolated', async () => {
      const a = makeSocket('a');
      const b = makeSocket('b');
      chat.resolveStreamId.mockResolvedValueOnce('sA');
      await gateway.handleJoin(a as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      chat.resolveStreamId.mockResolvedValueOnce('sB');
      await gateway.handleJoin(b as any, { orgSlug: 'club', streamSlug: 'mat-b' });

      chat.writeMessage.mockResolvedValueOnce({
        id: 'm2', nickname: 'A', content: 'only A', createdAt: new Date(),
      });
      await gateway.handleMessage(a as any, { nickname: 'A', content: 'only A' });

      const broadcasts = a._toEmits.filter((e) => e.event === 'message');
      expect(broadcasts).toHaveLength(1);
      expect(broadcasts[0].room).toBe('stream:sA');
      expect(broadcasts[0].room).not.toBe('stream:sB');
      expect(b._emitted.find((e) => e.event === 'message')).toBeUndefined();
    });

    it('room стабильна на весь сеанс — handleMessage не резолвит streamId заново', async () => {
      chat.resolveStreamId.mockResolvedValueOnce('sA');
      const sock = makeSocket('stable');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      chat.resolveStreamId.mockClear();

      chat.writeMessage.mockResolvedValueOnce({
        id: 'm1', nickname: 'A', content: 'hello', createdAt: new Date(),
      });
      await gateway.handleMessage(sock as any, { nickname: 'A', content: 'hello' });

      // handleMessage использует кэшированный streamId из join, без повторного resolve.
      expect(chat.resolveStreamId).not.toHaveBeenCalled();
      expect(chat.writeMessage).toHaveBeenCalledWith('sA', 'A', 'hello', undefined);
      expect(sock._joinedRooms).toEqual(['stream:sA']);
    });

    it('socket без предварительного join не сохраняет и не броадкастит', async () => {
      const orphan = makeSocket('orphan');
      await gateway.handleMessage(orphan as any, { nickname: 'X', content: 'hi' });
      expect(chat.writeMessage).not.toHaveBeenCalled();
      expect(orphan._toEmits).toHaveLength(0);
    });

    it('chat выключен (writeMessage вернул null) → клиенту emit chat_enabled=false', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      const sock = makeSocket('s');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a' });

      chat.writeMessage.mockResolvedValueOnce(null);
      chat.isChatEnabled.mockResolvedValueOnce(false);
      await gateway.handleMessage(sock as any, { nickname: 'X', content: 'hi' });

      const chatEnabledEvents = sock._emitted.filter((e) => e.event === 'chat_enabled');
      // Хотя бы один из них — false (последний после message).
      expect(chatEnabledEvents[chatEnabledEvents.length - 1].payload).toBe(false);
    });
  });

  describe('handleDisconnect — очищает internal maps', () => {
    it('удаляет socketStreamId и socketOrg записи', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      const sock = makeSocket('disc');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a' });

      gateway.handleDisconnect(sock as any);

      // После disconnect повторный message от того же socketId ничего не делает.
      await gateway.handleMessage(sock as any, { nickname: 'X', content: 'hi' });
      expect(chat.writeMessage).not.toHaveBeenCalled();
    });
  });

  describe('broadcastChatEnabled / broadcastChatCleared — мульти-room по orgSlug', () => {
    it('broadcastChatEnabled рассылается во все rooms, где есть зрители орги', async () => {
      // Подписываем 2 клиентов на разные Stream'ы одной орги.
      chat.resolveStreamId.mockResolvedValueOnce('sA');
      const a = makeSocket('a');
      await gateway.handleJoin(a as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      chat.resolveStreamId.mockResolvedValueOnce('sB');
      const b = makeSocket('b');
      await gateway.handleJoin(b as any, { orgSlug: 'club', streamSlug: 'mat-b' });

      const toMock = gateway.server.to as jest.Mock;
      toMock.mockClear();
      gateway.broadcastChatEnabled('club', false);
      const calledRooms = toMock.mock.calls.map((c) => c[0]).sort();
      expect(calledRooms).toEqual(['stream:sA', 'stream:sB']);
    });

    it('broadcastChatCleared со streamId шлёт только в room этого стрима', async () => {
      const toMock = gateway.server.to as jest.Mock;
      toMock.mockClear();
      gateway.broadcastChatCleared('club', 'sA');
      expect(toMock).toHaveBeenCalledWith('stream:sA');
      expect(toMock).toHaveBeenCalledTimes(1);
    });
  });
  describe('accessChanged — смена режима доступа Stream\'а', () => {
    let roomEmit: jest.Mock;
    let socketsLeave: jest.Mock;

    beforeEach(() => {
      roomEmit = jest.fn();
      socketsLeave = jest.fn();
      gateway.server = {
        to: jest.fn(() => ({ emit: roomEmit })),
        in: jest.fn(() => ({ socketsLeave })),
      } as any;
    });

    it('при закрытии одного потока удаляет из общего чата только его зрителей', async () => {
      chat.resolveStreamId.mockResolvedValueOnce('sA').mockResolvedValueOnce('sB');
      const a = makeSocket('a');
      const b = makeSocket('b');
      const join = { orgSlug: 'club', eventId: 'cup' };
      await gateway.handleJoin(a as any, { ...join, streamSlug: 'a' });
      await gateway.handleJoin(b as any, { ...join, streamSlug: 'b' });
      gateway.accessChanged('sA', true);
      expect(a._joinedRooms).toEqual([]);
      expect(a._emitted.some(e => e.event === 'access_changed')).toBe(true);
      expect(b._joinedRooms).toHaveLength(1);
      expect(gateway.getViewers('sA')).toBe(0);
      expect(gateway.getViewers('sB')).toBe(1);
      await gateway.handleMessage(a as any, { nickname: 'А', content: 'Запоздалое сообщение' });
      expect(chat.writeMessage).not.toHaveBeenCalled();
    });

    it('revoke: шлёт access_changed, опустошает комнату и обнуляет счётчик зрителей', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      await gateway.handleJoin(makeSocket('v1') as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      await gateway.handleJoin(makeSocket('v2') as any, { orgSlug: 'club', streamSlug: 'mat-a' });
      expect(gateway.getViewers('sA')).toBe(2);

      gateway.accessChanged('sA', true);

      expect(gateway.server.to).toHaveBeenCalledWith('stream:sA');
      expect(roomEmit).toHaveBeenCalledWith('access_changed');
      expect(socketsLeave).toHaveBeenCalledWith('stream:sA');
      expect(gateway.getViewers('sA')).toBe(0);

      // Отключённый сокет больше не пишет в комнату закрытого стрима.
      await gateway.handleMessage(makeSocket('v1') as any, { nickname: 'n', content: 'hi' });
      expect(chat.writeMessage).not.toHaveBeenCalled();
    });

    it('отзыв доступа посреди join: сокет со старым ключом перепроверяется и в комнату не входит', async () => {
      // Первая проверка ключа успевает пройти по старому режиму, но пока она
      // в полёте, организация закрывает стрим.
      chat.resolveStreamId
        .mockImplementationOnce(async () => {
          gateway.accessChanged('sA', true);
          return 'sA';
        })
        .mockResolvedValueOnce(null);
      const sock = makeSocket('late');

      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'mat-a', key: 'old' });

      expect(chat.resolveStreamId).toHaveBeenCalledTimes(2);
      expect(sock._joinedRooms).toEqual([]);
      expect(gateway.getViewers('sA')).toBe(0);
    });

    it('не передаёт историю приватной комнаты, если доступ отозван во время запроса', async () => {
      const sock = makeSocket('revoked');
      chat.resolveStreamId.mockResolvedValue('sA');
      chat.listMessages.mockImplementationOnce(async () => {
        gateway.accessChanged('sA', true);
        return { messages: [{ content: 'Закрыто' }], ttlMinutes: 180, chatEnabled: true };
      });
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'a', key: 'old' });
      expect(sock._emitted.map((e) => e.event)).toEqual(['viewers']);
    });

    it('не шлёт эхо отозванному сокету, сохранив рассылку для остальных зрителей', async () => {
      const sock = makeSocket('revoked');
      chat.resolveStreamId.mockResolvedValue('sA');
      await gateway.handleJoin(sock as any, { orgSlug: 'club', streamSlug: 'a' });
      const msg = { nickname: 'n', content: 'hi' };
      chat.writeMessage.mockImplementationOnce(async () => {
        gateway.accessChanged('sA', true);
        return msg;
      });
      await gateway.handleMessage(sock as any, msg);
      expect(sock._emitted.some((e) => e.event === 'message')).toBe(false);
      expect(sock._toEmits).toContainEqual({ room: 'stream:sA', event: 'message', payload: msg });
    });

    it('без revoke (стрим открыли): только уведомление, зрители остаются', async () => {
      chat.resolveStreamId.mockResolvedValue('sA');
      await gateway.handleJoin(makeSocket('v1') as any, { orgSlug: 'club', streamSlug: 'mat-a' });

      gateway.accessChanged('sA', false);

      expect(roomEmit).toHaveBeenCalledWith('access_changed');
      expect(socketsLeave).not.toHaveBeenCalled();
      expect(gateway.getViewers('sA')).toBe(1);
    });
  });
});
