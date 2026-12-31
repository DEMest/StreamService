import { Test } from '@nestjs/testing';
import { StreamService } from './stream.service';
import { PrismaService } from '../prisma/prisma.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { RecordingService } from '../recording/recording.service';
import { ChatService } from '../chat/chat.service';
import { ImageService } from '../storage/image.service';
import { StatsService } from '../stats/stats.service';
import { ChatGateway } from '../chat/chat.gateway';
import { EventLifecycleService } from '../event/event-lifecycle.service';
import { SeoPingService } from '../seo/seo-ping.service';
import { LiveAccessCache } from '../recording/live-access-cache';
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

const mockPrisma = {
  $transaction: jest.fn(),
  stream: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
  },
  broadcast: {
    create: jest.fn(),
    update: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  event: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
};
const mockMediamtx = {
  patchPath: jest.fn(),
  addPath: jest.fn(),
  replaceStreamPaths: jest.fn(),
  addStreamPaths: jest.fn(),
  deleteStreamPaths: jest.fn(),
  setStreamRecording: jest.fn(),
  listReadyPaths: jest.fn(),
};
// onStreamEnded должен возвращать Promise — StreamService.endBroadcast вешает на него .catch.
const mockRecording = {
  onStreamEnded: jest.fn().mockResolvedValue(undefined),
  deleteRecordingsForStreams: jest.fn().mockResolvedValue(undefined),
};
const mockChatService = { clearMessagesByStream: jest.fn() };
const mockImages = { upload: jest.fn(), delete: jest.fn(), serve: jest.fn() };
const mockStats = { getSnapshot: jest.fn() };
const mockChatGateway = {
  getViewers: jest.fn().mockReturnValue(0), accessChanged: jest.fn(),
  broadcastChatCleared: jest.fn(), broadcastEventChatCleared: jest.fn(),
};
const mockSeoPing = { streamStateChanged: jest.fn() };
const mockLiveAccess = { invalidate: jest.fn() };

describe('StreamService', () => {
  let service: StreamService;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockPrisma.$transaction.mockImplementation(async run => run(mockPrisma));
    mockRecording.onStreamEnded.mockResolvedValue(undefined);
    mockPrisma.event.updateMany.mockResolvedValue({ count: 0 });
    mockRecording.deleteRecordingsForStreams.mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        StreamService, EventLifecycleService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MediamtxService, useValue: mockMediamtx },
        { provide: RecordingService, useValue: mockRecording },
        { provide: ChatService, useValue: mockChatService },
        { provide: ImageService, useValue: mockImages },
        { provide: StatsService, useValue: mockStats },
        { provide: ChatGateway, useValue: mockChatGateway },
        { provide: SeoPingService, useValue: mockSeoPing },
        { provide: LiveAccessCache, useValue: mockLiveAccess },
      ],
    }).compile();
    service = module.get(StreamService);
  });

  describe('deleteForOrg', () => {
    const idle = { id: 's1', slug: 'court-a', isLive: false, currentBroadcastId: null, org: { slug: 'club' } };

    it('удаляет архив записей Stream\'а из S3 ДО каскадного удаления строк', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(idle);
      const order: string[] = [];
      mockRecording.deleteRecordingsForStreams.mockImplementation(async () => { order.push('s3'); });
      mockPrisma.stream.delete.mockImplementation(async () => { order.push('db'); });

      await service.deleteForOrg('o1', 's1');

      expect(mockRecording.deleteRecordingsForStreams).toHaveBeenCalledWith(['s1']);
      expect(order).toEqual(['s3', 'db']);
    });

    it('ошибка хранилища прерывает удаление — строки остаются, удаление можно повторить', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(idle);
      mockRecording.deleteRecordingsForStreams.mockRejectedValue(new Error('S3 down'));

      await expect(service.deleteForOrg('o1', 's1')).rejects.toThrow('S3 down');
      expect(mockPrisma.stream.delete).not.toHaveBeenCalled();
      // Пути приёма не тронуты — Stream остаётся рабочим.
      expect(mockMediamtx.deleteStreamPaths).not.toHaveBeenCalled();
    });
  });

  describe('rotateKey', () => {
    it('regenerates ingestKey and calls mediamtx.replaceStreamPaths (4 args, record from DB)', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', orgId: 'o1', slug: '', recordingEnabled: true,
        org: { slug: 'club' },
      });
      mockPrisma.stream.update.mockResolvedValue({
        id: 's1', orgId: 'o1', slug: '', ingestKey: 'newkey', ingestKeyCreatedAt: new Date(),
      });
      const result = await service.rotateKey('s1');
      expect(mockMediamtx.replaceStreamPaths).toHaveBeenCalledWith(
        'club', '', expect.any(String), true,
      );
      expect(result.ingestKey).toBeDefined();
    });

    it('replaces passphrase for named Stream, passing recordingEnabled=false through', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's2', orgId: 'o1', slug: 'tournament', recordingEnabled: false,
        org: { slug: 'club' },
      });
      mockPrisma.stream.update.mockResolvedValue({
        id: 's2', orgId: 'o1', slug: 'tournament', ingestKey: 'newkey2', ingestKeyCreatedAt: new Date(),
      });
      await service.rotateKey('s2');
      expect(mockMediamtx.replaceStreamPaths).toHaveBeenCalledWith(
        'club', 'tournament', expect.any(String), false,
      );
    });
  });

  describe('startBroadcast', () => {
    it('creates Broadcast and sets stream.isLive=true', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', name: 'My Stream', description: null, isLive: false, currentBroadcastId: null,
      });
      mockPrisma.broadcast.create.mockResolvedValue({ id: 'b1' });
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.startBroadcast('s1');
      expect(mockPrisma.broadcast.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ streamId: 's1', title: 'My Stream' }),
      }));
      expect(mockPrisma.stream.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { isLive: true, currentBroadcastId: 'b1' },
      }));
      expect(r).toEqual({ ok: true, broadcastId: 'b1' });
    });

    it('returns alreadyLive when stream is already live', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({ id: 's1', isLive: true });
      const r = await service.startBroadcast('s1');
      expect(r).toEqual({ alreadyLive: true });
      expect(mockPrisma.broadcast.create).not.toHaveBeenCalled();
    });

    it('creates Broadcast without eventId linking', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', name: 'Mat A', description: null, isLive: false, currentBroadcastId: null,
      });
      mockPrisma.broadcast.create.mockResolvedValue({ id: 'b1' });
      mockPrisma.stream.update.mockResolvedValue({});

      await service.startBroadcast('s1');
      const createArgs = mockPrisma.broadcast.create.mock.calls[0][0];
      expect(createArgs.data).not.toHaveProperty('eventId');
      expect(createArgs.data).toEqual({
        streamId: 's1',
        title: 'Mat A',
        description: undefined,
        startedAt: expect.any(Date),
      });
    });
  });

  describe('endBroadcast', () => {
    it('closes broadcast and triggers recording (basePath only)', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', orgId: 'o1', slug: '',
        isLive: true, currentBroadcastId: 'b1',
        recordingEnabled: false, recordingMode: 'manual',
        org: { slug: 'myorg' },
      });
      mockPrisma.broadcast.update.mockResolvedValue({});
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.endBroadcast('s1');
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'b1' },
        data: expect.objectContaining({ endedAt: expect.any(Date) }),
      }));
      expect(mockPrisma.stream.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { isLive: false, currentBroadcastId: null },
      }));
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'myorg');
      expect(r).toEqual({ ok: true });
    });

    it('returns alreadyOff when stream not live', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', isLive: false, currentBroadcastId: null,
      });
      const r = await service.endBroadcast('s1');
      expect(r).toEqual({ alreadyOff: true });
    });
  });

  describe('endBroadcast — режимы записи', () => {
    const baseStream = {
      id: 's1', slug: 'court-a', isLive: true, currentBroadcastId: 'b1',
      org: { slug: 'club' },
    };

    it('auto: закрывает Broadcast, финализирует и ВЫКЛЮЧАЕТ запись', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        ...baseStream, recordingMode: 'auto', recordingEnabled: true,
      });
      mockPrisma.broadcast.update.mockResolvedValue({});
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.endBroadcast('s1');

      expect(r).toEqual({ ok: true });
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'b1' },
        data: expect.objectContaining({ endedAt: expect.any(Date) }),
      }));
      expect(mockMediamtx.setStreamRecording).toHaveBeenCalledWith('club', 'court-a', false);
      expect(mockPrisma.stream.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { recordingEnabled: false },
      }));
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'club/court-a');
    });

    it('manual + запись включена: ПАУЗА — Broadcast открыт, isLive=false, финализации нет', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        ...baseStream, recordingMode: 'manual', recordingEnabled: true,
      });
      mockPrisma.broadcast.update.mockResolvedValue({});
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.endBroadcast('s1');

      expect(r).toEqual({ paused: true });
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith({
        where: { id: 'b1' },
        data: { pausedAt: expect.any(Date) },
      });
      expect(mockPrisma.stream.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { isLive: false },
      });
      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
    });

    it('manual + запись выключена: закрывает и финализирует (сегменты могли быть записаны ранее)', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        ...baseStream, recordingMode: 'manual', recordingEnabled: false,
      });
      mockPrisma.broadcast.update.mockResolvedValue({});
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.endBroadcast('s1');

      expect(r).toEqual({ ok: true });
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'club/court-a');
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
    });
  });

  describe('startBroadcast — resume склейки', () => {
    it('открытый currentBroadcastId → resume: pausedAt=null, isLive=true, новый Broadcast не создаётся', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', name: 'X', description: null, isLive: false, currentBroadcastId: 'b1',
      });
      mockPrisma.broadcast.findFirst.mockResolvedValue({ id: 'b1' });
      mockPrisma.broadcast.update.mockResolvedValue({});
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.startBroadcast('s1');

      expect(r).toEqual({ ok: true, broadcastId: 'b1', resumed: true });
      expect(mockPrisma.broadcast.create).not.toHaveBeenCalled();
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith({
        where: { id: 'b1' },
        data: { pausedAt: null },
      });
    });

    it('протухший указатель (Broadcast уже закрыт кроном) → чистит и создаёт новый', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({
        id: 's1', name: 'X', description: null, isLive: false, currentBroadcastId: 'b-stale',
      });
      mockPrisma.broadcast.findFirst.mockResolvedValue(null);
      mockPrisma.broadcast.create.mockResolvedValue({ id: 'b2' });
      mockPrisma.stream.update.mockResolvedValue({});

      const r = await service.startBroadcast('s1');

      expect(r).toEqual({ ok: true, broadcastId: 'b2' });
      expect(mockPrisma.broadcast.create).toHaveBeenCalled();
    });
  });

  describe('finalizeStaleGlue', () => {
    const pausedAt = new Date(0);
    const stream = {
      id: 's1', slug: 'court-a', orgId: 'o1', org: { slug: 'club' },
      currentBroadcastId: 'b1', isLive: false, recordingMode: 'manual',
    };

    beforeEach(() => {
      mockPrisma.broadcast.findMany.mockResolvedValue([{ id: 'b1', streamId: 's1' }]);
      mockPrisma.stream.findUnique.mockResolvedValue(stream);
      mockPrisma.broadcast.findFirst.mockResolvedValue({ id: 'b1', pausedAt });
    });

    it('повторно проверяет срок паузы и закрывает эфир в момент обрыва', async () => {
      await service.finalizeStaleGlue();

      const where = mockPrisma.broadcast.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ endedAt: null, pausedAt: { not: null, lt: expect.any(Date) } });
      expect(mockPrisma.broadcast.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'b1', streamId: 's1', endedAt: null, pausedAt: { lt: where.pausedAt.lt } },
      }));
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith({
        where: { id: 'b1', streamId: 's1', endedAt: null, pausedAt },
        data: { endedAt: pausedAt, pausedAt: null },
      });
      expect(mockPrisma.stream.update).toHaveBeenCalledWith({
        where: { id: 's1', orgId: 'o1' },
        data: { currentBroadcastId: null },
      });
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'club/court-a');
    });

    it('не трогает новый Broadcast и его исходники', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue({ ...stream, currentBroadcastId: 'b2' });
      await service.finalizeStaleGlue();

      expect(mockPrisma.broadcast.update).not.toHaveBeenCalled();
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
    });

    it('ждёт завершения publish и пропускает возобновившийся эфир', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(stream);
      let resume!: () => void;
      mockPrisma.broadcast.update.mockImplementationOnce(() => new Promise<void>((resolve) => {
        resume = resolve;
      }));
      mockPrisma.stream.update.mockImplementationOnce(async () => {
        mockPrisma.stream.findUnique.mockResolvedValue({ ...stream, isLive: true });
      });

      const publish = service.handleWebhook('live/club/court-a', 'publish');
      await new Promise((resolve) => setImmediate(resolve));
      const cron = service.finalizeStaleGlue();
      await new Promise((resolve) => setImmediate(resolve));
      resume();
      await Promise.all([publish, cron]);
      await new Promise((resolve) => setImmediate(resolve));

      expect(mockPrisma.broadcast.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.stream.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.stream.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { isLive: true } });
      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
    });
  });

  describe('setRecording — финализация склейки', () => {
    const pausedAt = new Date('2026-07-03T10:00:00Z');
    const paused = {
      id: 's1', orgId: 'o1', slug: 'court-a', org: { slug: 'club' },
      isLive: false, currentBroadcastId: 'b1', recordingEnabled: true, recordingMode: 'manual',
    };
    const finish = { enabled: false, expected: { broadcastId: 'b1', pausedAt: pausedAt.toISOString() } };

    beforeEach(() => {
      mockMediamtx.listReadyPaths.mockResolvedValue(new Set());
      mockPrisma.stream.findFirst.mockResolvedValue(paused);
      mockPrisma.stream.update.mockImplementation(async ({ data }) => ({ ...paused, ...data }));
      mockPrisma.broadcast.findFirst.mockResolvedValue({ id: 'b1', pausedAt });
    });

    it('отклоняет старое подтверждение до отключения записи возобновившегося эфира', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ ...paused, isLive: true });

      await expect(service.setRecording('o1', 's1', finish)).rejects.toBeInstanceOf(ConflictException);
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
    });

    it('возвращает время паузы только своего эфира и не принимает его после повторного обрыва', async () => {
      mockPrisma.stream.findFirst.mockResolvedValueOnce({ ...paused, broadcasts: [] });
      const detail = await service.getByIdForOrg('o1', 's1');
      expect(detail.pausedAt).toEqual(pausedAt);
      expect(mockPrisma.broadcast.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'b1', streamId: 's1', stream: { orgId: 'o1' }, endedAt: null },
      }));
      mockPrisma.broadcast.findFirst.mockResolvedValue({ id: 'b1', pausedAt: new Date(+pausedAt + 5000) });
      await expect(service.setRecording('o1', 's1', { mode: 'auto', expected: finish.expected }))
        .rejects.toBeInstanceOf(ConflictException);
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
      expect(mockPrisma.broadcast.update).not.toHaveBeenCalled();
    });

    it('не применяет подтверждение к другому эфиру или уже завершённой паузе', async () => {
      for (const currentBroadcastId of ['b2', null]) {
        mockPrisma.stream.findFirst.mockResolvedValue({ ...paused, currentBroadcastId });
        await expect(service.setRecording('o1', 's1', finish)).rejects.toBeInstanceOf(ConflictException);
      }
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
    });

    it('не завершает запись, пока publish в пути или сигнал нельзя проверить', async () => {
      mockMediamtx.listReadyPaths.mockResolvedValueOnce(new Set(['club/court-a'])).mockRejectedValueOnce(new Error());
      await expect(service.setRecording('o1', 's1', finish)).rejects.toBeInstanceOf(ConflictException);
      await expect(service.setRecording('o1', 's1', finish)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
    });

    it('ждёт незавершённый publish перед проверкой паузы', async () => {
      mockPrisma.stream.findUnique.mockResolvedValue(paused);
      let resume!: () => void;
      mockPrisma.broadcast.update.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
      mockPrisma.stream.update.mockImplementationOnce(async () => {
        mockPrisma.stream.findFirst.mockResolvedValue({ ...paused, isLive: true });
      });

      const publish = service.handleWebhook('live/club/court-a', 'publish');
      await new Promise(resolve => setImmediate(resolve));
      const stop = expect(service.setRecording('o1', 's1', finish)).rejects.toBeInstanceOf(ConflictException);
      await new Promise(resolve => setImmediate(resolve));
      resume();
      await Promise.all([publish, stop]);
      await new Promise(resolve => setImmediate(resolve));
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
    });

    it('проверяет формат условия и назначение исполнителя до управления записью', async () => {
      await expect(service.setRecording('o1', 's1', { enabled: false, expected: {} as never }))
        .rejects.toBeInstanceOf(BadRequestException);
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await expect(service.setRecording('o1', 's1', finish, 'user')).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.stream.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({ orgId: 'o1', executors: expect.any(Object) }),
      }));
      expect(mockMediamtx.setStreamRecording).not.toHaveBeenCalled();
    });

    it('REC off при открытой паузе (не в эфире) → Broadcast закрывается endedAt=pausedAt и финализируется', async () => {
      const result = await service.setRecording('o1', 's1', finish);

      expect(result.currentBroadcastId).toBeNull();
      expect(mockMediamtx.setStreamRecording).toHaveBeenCalledWith('club', 'court-a', false);
      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith({
        where: { id: 'b1', streamId: 's1', endedAt: null, pausedAt },
        data: { endedAt: pausedAt, pausedAt: null },
      });
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'club/court-a');
    });

    it('REC off когда стрим В ЭФИРЕ → только флаги, финализации нет', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ ...paused, isLive: true });
      await service.setRecording('o1', 's1', { enabled: false, expected: { broadcastId: 'b1', pausedAt: null } });

      expect(mockRecording.onStreamEnded).not.toHaveBeenCalled();
      expect(mockMediamtx.setStreamRecording).toHaveBeenCalledWith('club', 'court-a', false);
    });

    it('смена режима на auto при открытой паузе → финализация', async () => {
      await service.setRecording('o1', 's1', { mode: 'auto' });
      expect(mockRecording.onStreamEnded).toHaveBeenCalledWith('b1', 'club/court-a');
    });
  });

  describe('verifyIngestKey', () => {
    it('accepts matching key', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        ingestKey: 'k1', org: { isActive: true },
      });
      const ok = await service.verifyIngestKey('club', '', 'k1');
      expect(ok).toBe(true);
    });

    it('rejects wrong key', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        ingestKey: 'k1', org: { isActive: true },
      });
      const ok = await service.verifyIngestKey('club', '', 'wrong');
      expect(ok).toBe(false);
    });

    it('rejects when org is inactive', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        ingestKey: 'k1', org: { isActive: false },
      });
      const ok = await service.verifyIngestKey('club', '', 'k1');
      expect(ok).toBe(false);
    });

    it('returns false when stream not found', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      const ok = await service.verifyIngestKey('ghost', '', 'any');
      expect(ok).toBe(false);
    });
  });

  describe('resolvePathToStream', () => {
    it('resolves "live/<orgSlug>" to default Stream', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 's1', orgId: 'o1', slug: '',
      });
      const r = await service.resolvePathToStream('live/myorg');
      expect(r?.stream.id).toBe('s1');
      expect(mockPrisma.stream.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          slug: '',
          org: { slug: 'myorg' },
        }),
      }));
    });

    it('resolves "live/<org>/<streamSlug>" to named Stream', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 's2', orgId: 'o1', slug: 'court-a',
      });
      const r = await service.resolvePathToStream('live/myorg/court-a');
      expect(r?.stream.id).toBe('s2');
      expect(mockPrisma.stream.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          slug: 'court-a',
          org: { slug: 'myorg' },
        }),
      }));
    });

    it('returns null for invalid path', async () => {
      const r = await service.resolvePathToStream('garbage');
      expect(r).toBeNull();
    });

    it('returns null when Stream not found', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      const r = await service.resolvePathToStream('live/ghost');
      expect(r).toBeNull();
    });
  });

  describe('handleWebhook (lifecycle)', () => {
    function mockResolveReturning(stream: any) {
      mockPrisma.stream.findFirst.mockResolvedValueOnce(stream);
    }

    it('publish открывает эфир и освобождает webhook до записи статуса турнира', async () => {
      let finishEventUpdate!: (value: { count: number }) => void;
      const eventUpdate = new Promise<{ count: number }>((resolve) => { finishEventUpdate = resolve; });
      mockPrisma.event.updateMany.mockReturnValueOnce(eventUpdate);
      const stream = { id: 's1', orgId: 'o1', slug: '' };
      mockResolveReturning(stream);
      // ensureAutoRecording: findUnique — recordingMode='manual' → early return
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', slug: '',
        recordingEnabled: false, recordingMode: 'manual',
        org: { slug: 'a' },
      });
      // startBroadcast: findUnique для проверки isLive
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', name: 'Stream', description: null, isLive: false, currentBroadcastId: null,
      });
      mockPrisma.broadcast.create.mockResolvedValueOnce({ id: 'b1' });
      mockPrisma.stream.update.mockResolvedValueOnce({});

      await service.handleWebhook('live/a', 'publish');

      expect(mockPrisma.broadcast.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.event.updateMany).not.toHaveBeenCalled();

      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mockPrisma.event.updateMany).toHaveBeenCalledTimes(1);
      finishEventUpdate({ count: 1 });
    });

    it('publish когда stream уже live → startBroadcast идемпотентен (alreadyLive)', async () => {
      const stream = { id: 's1', orgId: 'o1', slug: '' };
      mockResolveReturning(stream);
      // ensureAutoRecording: findUnique — recordingMode='manual' → early return
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', slug: '',
        recordingEnabled: false, recordingMode: 'manual',
        org: { slug: 'a' },
      });
      // startBroadcast: stream уже live → alreadyLive
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', name: 'Stream', description: null, isLive: true, currentBroadcastId: null,
      });

      await service.handleWebhook('live/a', 'publish');

      expect(mockPrisma.broadcast.create).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mockPrisma.event.updateMany).not.toHaveBeenCalled();
    });

    it('unpublish → endBroadcast', async () => {
      const stream = { id: 's1', orgId: 'o1', slug: '' };
      mockResolveReturning(stream);
      // endBroadcast: findUnique с org-relation
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', orgId: 'o1', slug: '',
        isLive: true, currentBroadcastId: 'b1',
        recordingEnabled: false, recordingMode: 'manual',
        org: { slug: 'a' },
      });
      mockPrisma.broadcast.update.mockResolvedValueOnce({});
      mockPrisma.stream.update.mockResolvedValueOnce({});

      await service.handleWebhook('live/a', 'unpublish');

      expect(mockPrisma.broadcast.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'b1' },
        data: expect.objectContaining({ endedAt: expect.any(Date) }),
      }));
    });

    it('unpublish когда stream не live → endBroadcast идемпотентен (alreadyOff)', async () => {
      const stream = { id: 's1', orgId: 'o1', slug: '' };
      mockResolveReturning(stream);
      mockPrisma.stream.findUnique.mockResolvedValueOnce({
        id: 's1', isLive: false, currentBroadcastId: null,
      });

      await service.handleWebhook('live/a', 'unpublish');

      expect(mockPrisma.broadcast.update).not.toHaveBeenCalled();
    });

    it('игнорирует webhook когда путь не резолвится', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await service.handleWebhook('live/ghost', 'publish');
      expect(mockPrisma.broadcast.create).not.toHaveBeenCalled();
    });

    it('concurrent publish webhooks создают РОВНО ОДИН Broadcast (mutex)', async () => {
      const stream = { id: 's-race', orgId: 'o1', slug: '' };

      mockPrisma.stream.findFirst.mockImplementation(async ({ where }: any) => {
        if (where?.slug === '' && where?.org?.slug === 'a') return stream;
        return null;
      });

      // ensureAutoRecording для обоих webhook'ов
      mockPrisma.stream.findUnique
        .mockResolvedValue({
          id: 's-race', slug: '',
          recordingEnabled: false, recordingMode: 'manual',
          org: { slug: 'a' },
        });

      // startBroadcast — оба раза вернём isLive=false, но mutex гарантирует
      // что второй startBroadcast видит isLive=true после первого update.
      // Здесь проверяем что broadcast.create вызван только 1 раз.
      mockPrisma.stream.findUnique
        .mockResolvedValueOnce({ id: 's-race', slug: '', recordingEnabled: false, recordingMode: 'manual', org: { slug: 'a' } })
        .mockResolvedValueOnce({ id: 's-race', name: 'Stream', description: null, isLive: false, currentBroadcastId: null })
        .mockResolvedValueOnce({ id: 's-race', slug: '', recordingEnabled: false, recordingMode: 'manual', org: { slug: 'a' } })
        .mockResolvedValueOnce({ id: 's-race', name: 'Stream', description: null, isLive: true, currentBroadcastId: null });
      mockPrisma.broadcast.create.mockResolvedValue({ id: 'b-once' });
      mockPrisma.stream.update.mockResolvedValue({});

      await Promise.all([
        service.handleWebhook('live/a', 'publish'),
        service.handleWebhook('live/a', 'publish'),
      ]);

      // Broadcast создан строго один раз (второй видит isLive=true → alreadyLive).
      expect(mockPrisma.broadcast.create).toHaveBeenCalledTimes(1);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mockPrisma.event.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateConfig', () => {
    const baseRow = {
      id: 'st-1', orgId: 'org-1', slug: '', name: 'Main',
      ingestKey: 'k', previewKey: null,
      isPublic: true, previewMode: 'multicam',
      isLive: false,
      org: { slug: 'club' },
    };

    it('обновляет косметические поля без обращения к MediaMTX', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(baseRow);
      mockPrisma.stream.update.mockResolvedValue({ ...baseRow, name: 'Renamed' });

      const r = await service.updateConfig('org-1', 'st-1', { name: 'Renamed' });
      expect(r.name).toBe('Renamed');
      expect(mockMediamtx.replaceStreamPaths).not.toHaveBeenCalled();
      expect(mockPrisma.stream.update).toHaveBeenCalledTimes(1);
    });

    it('updates feedMode', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(baseRow);
      mockPrisma.stream.update.mockResolvedValue({ ...baseRow, feedMode: 'single' });

      const r = await service.updateConfig('org-1', 'st-1', { feedMode: 'single' });
      expect((r as any).feedMode).toBe('single');
      expect(mockPrisma.stream.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ feedMode: 'single' }),
      }));
    });

    it('rejects invalid feedMode', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(baseRow);
      await expect(service.updateConfig('org-1', 'st-1', { feedMode: 'foo' as any }))
        .rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
    });

    describe('режим доступа', () => {
      it('закрытие выпускает новый previewKey, сбрасывает кэш live HLS и отключает зрителей', async () => {
        mockPrisma.stream.findFirst.mockResolvedValue(baseRow);
        mockPrisma.stream.update.mockResolvedValue({ ...baseRow, isPublic: false, previewKey: 'x' });

        await service.updateConfig('org-1', 'st-1', { isPublic: false });

        const data = mockPrisma.stream.update.mock.calls[0][0].data;
        expect(data.isPublic).toBe(false);
        expect(data.previewKey).toMatch(/^[0-9a-f]{64}$/);
        expect(mockLiveAccess.invalidate).toHaveBeenCalled();
        expect(mockChatGateway.accessChanged).toHaveBeenCalledWith('st-1', true);
      });

      it('ключ, оставшийся от прошлой приватной сессии, не переиспользуется', async () => {
        mockPrisma.stream.findFirst.mockResolvedValue({ ...baseRow, previewKey: 'stale' });
        mockPrisma.stream.update.mockResolvedValue({ ...baseRow, isPublic: false });

        await service.updateConfig('org-1', 'st-1', { isPublic: false });

        const data = mockPrisma.stream.update.mock.calls[0][0].data;
        expect(data.previewKey).not.toBe('stale');
        expect(data.previewKey).toMatch(/^[0-9a-f]{64}$/);
      });

      it('повторное «приватная» у приватного стрима ссылку не меняет и никого не отключает', async () => {
        mockPrisma.stream.findFirst.mockResolvedValue({ ...baseRow, isPublic: false, previewKey: 'keep' });
        mockPrisma.stream.update.mockResolvedValue({ ...baseRow, isPublic: false, previewKey: 'keep' });

        await service.updateConfig('org-1', 'st-1', { isPublic: false });

        expect(mockPrisma.stream.update.mock.calls[0][0].data.previewKey).toBeUndefined();
        expect(mockLiveAccess.invalidate).not.toHaveBeenCalled();
        expect(mockChatGateway.accessChanged).not.toHaveBeenCalled();
      });

      it('открытие обнуляет ключ и сообщает зрителям, не выгоняя их', async () => {
        mockPrisma.stream.findFirst.mockResolvedValue({ ...baseRow, isPublic: false, previewKey: 'k1' });
        mockPrisma.stream.update.mockResolvedValue({ ...baseRow, isPublic: true, previewKey: null });

        await service.updateConfig('org-1', 'st-1', { isPublic: true });

        const data = mockPrisma.stream.update.mock.calls[0][0].data;
        expect(data).toEqual(expect.objectContaining({ isPublic: true, previewKey: null }));
        expect(mockLiveAccess.invalidate).toHaveBeenCalled();
        expect(mockChatGateway.accessChanged).toHaveBeenCalledWith('st-1', false);
      });
    });
  });

  describe('rotatePreviewKeyForOrg', () => {
    const privateRow = {
      id: 'st-1', orgId: 'org-1', slug: 'court', isPublic: false, previewKey: 'old',
      org: { slug: 'club' },
    };

    it('выпускает новый ключ, гасит старый адрес и отключает его зрителей', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(privateRow);
      mockPrisma.stream.update.mockResolvedValue({ ...privateRow, previewKey: 'new' });

      await service.rotatePreviewKeyForOrg('org-1', 'st-1');

      const data = mockPrisma.stream.update.mock.calls[0][0].data;
      expect(data.previewKey).toMatch(/^[0-9a-f]{64}$/);
      expect(mockLiveAccess.invalidate).toHaveBeenCalled();
      expect(mockChatGateway.accessChanged).toHaveBeenCalledWith('st-1', true);
      // Ссылка зрителя — не ингест: энкодер не должен переподключаться.
      expect(mockMediamtx.replaceStreamPaths).not.toHaveBeenCalled();
    });

    it('у публичного стрима ссылки нет — 400', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ ...privateRow, isPublic: true, previewKey: null });

      await expect(service.rotatePreviewKeyForOrg('org-1', 'st-1')).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
    });

    it('чужой стрим — 404', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);

      await expect(service.rotatePreviewKeyForOrg('org-1', 'st-x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getByIdForOrg — DTO includes recording fields', () => {
    it('returns recordingEnabled and recordingMode in DTO', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 'st-1', orgId: 'org-1', slug: '', name: 'Main',
        description: null, isPublic: true, previewKey: null,
        previewMode: 'multicam', previewImagePath: null,
        isLive: false,
        ingestKeyCreatedAt: new Date(), currentBroadcastId: null,
        createdAt: new Date(),
        ingestKey: 'secret',
        broadcasts: [],
        recordingEnabled: true,
        recordingMode: 'auto',
      });
      const r = await service.getByIdForOrg('org-1', 'st-1');
      expect((r as any).recordingEnabled).toBe(true);
      expect((r as any).recordingMode).toBe('auto');
    });
  });

  describe('listBroadcastsForOrg', () => {
    it('throws NotFoundException (404) for cross-tenant stream', async () => {
      // loadForOrg → findFirst returns null (stream belongs to another org)
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await expect(service.listBroadcastsForOrg('org-1', 'st-foreign'))
        .rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.broadcast.findMany).not.toHaveBeenCalled();
    });

    it('returns broadcasts mapped with recording (singular) from recordings[0]', async () => {
      // loadForOrg succeeds
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 'st-1', orgId: 'org-1', slug: '',
        org: { slug: 'club' },
      });
      const now = new Date();
      mockPrisma.broadcast.findMany.mockResolvedValue([
        {
          id: 'b1', title: 'Broadcast 1', description: null,
          startedAt: now, endedAt: now,
          // fileSize приходит из Prisma как BigInt (колонка bigint) —
          // наружу обязан уехать number, иначе ответ не сериализуется.
          recordings: [{ id: 'r1', status: 'ready', fileSize: 1024n, duration: 3600 }],
        },
        {
          id: 'b2', title: 'Broadcast 2', description: null,
          startedAt: now, endedAt: now,
          recordings: [],
        },
      ]);

      const result = await service.listBroadcastsForOrg('org-1', 'st-1');

      expect(result).toHaveLength(2);
      // First broadcast: recording is the first element of recordings[]
      expect(result[0].recording).toEqual({ id: 'r1', status: 'ready', fileSize: 1024, duration: 3600 });
      expect((result[0] as any).recordings).toBeUndefined();
      // Second broadcast: no recordings → recording is null
      expect(result[1].recording).toBeNull();
    });

    it('queries with correct where-clause (streamId + endedAt not null)', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 'st-1', orgId: 'org-1', slug: '',
        org: { slug: 'club' },
      });
      mockPrisma.broadcast.findMany.mockResolvedValue([]);

      await service.listBroadcastsForOrg('org-1', 'st-1');

      expect(mockPrisma.broadcast.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { streamId: 'st-1', endedAt: { not: null } },
          orderBy: { startedAt: 'desc' },
        }),
      );
    });

    it('hasPreview: true когда есть previewImagePath, false когда нет; сырой ключ наружу не отдаётся', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 'st-1', orgId: 'org-1', slug: '',
        org: { slug: 'club' },
      });
      mockPrisma.broadcast.findMany.mockResolvedValue([
        {
          id: 'b1', title: null, description: null,
          startedAt: new Date(), endedAt: new Date(),
          previewImagePath: 'archive/club/b1/preview.jpg',
          recordings: [],
        },
        {
          id: 'b2', title: null, description: null,
          startedAt: new Date(), endedAt: new Date(),
          previewImagePath: null,
          recordings: [],
        },
      ]);

      const result = await service.listBroadcastsForOrg('org-1', 'st-1');

      expect(result[0].hasPreview).toBe(true);
      expect(result[1].hasPreview).toBe(false);
      expect((result[0] as any).previewImagePath).toBeUndefined();
    });
  });

  describe('uploadPreviewForOrg', () => {
    it('throws NotFoundException (404) for cross-tenant stream, upload not called', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await expect(service.uploadPreviewForOrg('org-2', 'st-1', Buffer.from('x')))
        .rejects.toBeInstanceOf(NotFoundException);
      expect(mockImages.upload).not.toHaveBeenCalled();
    });

    it('uploads to S3 key images/stream/<id>.jpg and stores it as previewImagePath', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ id: 'st-1', orgId: 'org-1' });
      mockPrisma.stream.update.mockResolvedValue({});
      const r = await service.uploadPreviewForOrg('org-1', 'st-1', Buffer.from('img'));
      expect(mockImages.upload).toHaveBeenCalledWith('images/stream/st-1.jpg', Buffer.from('img'));
      expect(mockPrisma.stream.update).toHaveBeenCalledWith({
        where: { id: 'st-1', orgId: 'org-1' },
        data: { previewImagePath: 'images/stream/st-1.jpg' },
      });
      expect(r).toEqual({ ok: true, previewImagePath: 'images/stream/st-1.jpg' });
    });
  });

  describe('deletePreviewForOrg', () => {
    it('throws NotFoundException (404) for cross-tenant stream', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await expect(service.deletePreviewForOrg('org-1', 'st-foreign'))
        .rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.stream.update).not.toHaveBeenCalled();
    });

    it('deletes S3 object and clears previewImagePath', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ id: 'st-1', orgId: 'org-1' });
      mockPrisma.stream.update.mockResolvedValue({});
      const r = await service.deletePreviewForOrg('org-1', 'st-1');
      expect(mockImages.delete).toHaveBeenCalledWith('images/stream/st-1.jpg');
      expect(mockPrisma.stream.update).toHaveBeenCalledWith({
        where: { id: 'st-1' },
        data: { previewImagePath: null },
      });
      expect(r).toEqual({ ok: true });
    });
  });

  describe('clearChatForOrg', () => {
    it('throws NotFoundException (404) for cross-tenant stream', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue(null);
      await expect(service.clearChatForOrg('org-1', 'st-foreign'))
        .rejects.toBeInstanceOf(NotFoundException);
      expect(mockChatService.clearMessagesByStream).not.toHaveBeenCalled();
    });

    it('delegates to chatService.clearMessagesByStream(streamId)', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({
        id: 'st-1', orgId: 'org-1', slug: '',
        org: { slug: 'club' },
      });
      mockChatService.clearMessagesByStream.mockResolvedValue({ deleted: 3 });

      const r = await service.clearChatForOrg('org-1', 'st-1');

      expect(mockChatService.clearMessagesByStream).toHaveBeenCalledWith('st-1');
      expect(mockChatGateway.broadcastChatCleared).toHaveBeenCalledWith('club', 'st-1');
      expect(r).toEqual({ deleted: 3 });
    });

    it('уведомляет только зрителей турнира об очистке его общего чата', async () => {
      mockPrisma.stream.findFirst.mockResolvedValue({ id: 'st-1', orgId: 'org-1', org: { slug: 'club' } });
      mockChatService.clearMessagesByStream.mockResolvedValue({ deleted: 3, eventId: 'cup' });
      const r = await service.clearChatForOrg('org-1', 'st-1');
      expect(mockChatGateway.broadcastEventChatCleared).toHaveBeenCalledWith('cup');
      expect(mockChatGateway.broadcastChatCleared).not.toHaveBeenCalled();
      expect(r).toEqual({ deleted: 3 });
    });
  });
});
