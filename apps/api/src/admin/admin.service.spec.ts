import { Test } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { RecordingService } from '../recording/recording.service';
import { S3Service } from '../storage/s3.service';
import { ConflictException, NotFoundException } from '@nestjs/common';

const mockPrisma = {
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  event: { findMany: jest.fn() },
  venue: { findMany: jest.fn() },
  athlete: { findMany: jest.fn() },
  authRollout: { findUnique: jest.fn() },
  organization: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  stream: {
    create: jest.fn(),
    findMany: jest.fn(),
  },
};
const mockS3 = { deleteObjects: jest.fn() };
const mockRecording = { deleteRecordingsForStreams: jest.fn() };
const mockMediamtx = {
  addPath: jest.fn(),
  deletePath: jest.fn(),
  addStreamPaths: jest.fn(),
  deleteStreamPaths: jest.fn(),
};

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockPrisma.$transaction.mockImplementation((run) => run(mockPrisma));
    mockPrisma.$queryRaw.mockResolvedValue([{ id: 'org' }]);
    mockPrisma.event.findMany.mockResolvedValue([]);
    mockPrisma.venue.findMany.mockResolvedValue([]);
    mockPrisma.athlete.findMany.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MediamtxService, useValue: mockMediamtx },
        { provide: RecordingService, useValue: mockRecording },
        { provide: S3Service, useValue: mockS3 },
      ],
    }).compile();
    service = module.get(AdminService);
  });

  it('creates org with name defaulted to slug (login)', async () => {
    mockPrisma.organization.create.mockResolvedValue({
      id: '1', slug: 'club', name: 'club', isActive: true, createdAt: new Date(),
    });
    const result = await service.createOrg({ slug: 'club', password: 'pass' });
    expect(result.slug).toBe('club');
    expect(mockPrisma.organization.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ slug: 'club', name: 'club' }),
    }));
    // Stream'ы больше не создаются автоматически при создании орги (Task 2).
    expect(mockPrisma.stream.create).not.toHaveBeenCalled();
  });

  it('не создаёт новый общий вход после запуска приглашений', async () => {
    mockPrisma.authRollout.findUnique.mockResolvedValue({ name: 'organizations' });
    await expect(service.createOrg({ slug: 'club', password: 'pass' })).rejects.toBeInstanceOf(ConflictException);
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it('throws ConflictException when slug already taken', async () => {
    const p2002 = Object.assign(new Error('Unique constraint'), { code: 'P2002' });
    mockPrisma.organization.create.mockRejectedValue(p2002);
    await expect(service.createOrg({ slug: 'club', password: 'pass' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws ConflictException when renaming org to an already-taken name', async () => {
    const p2002 = Object.assign(new Error('Unique constraint'), { code: 'P2002' });
    mockPrisma.organization.update.mockRejectedValue(p2002);
    await expect(service.updateOrg('club', { name: 'taken' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws NotFoundException when deleting non-existent org', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(null);
    await expect(service.deleteOrg('ghost')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes all stream paths of org when deleting org', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      id: 'org',
      streams: [
        { id: 's0', slug: '' },
        { id: 's1', slug: 'tournament' },
      ],
    });
    mockPrisma.organization.delete.mockResolvedValue({});
    await service.deleteOrg('club');
    expect(mockMediamtx.deleteStreamPaths).toHaveBeenCalledWith('club', '');
    expect(mockMediamtx.deleteStreamPaths).toHaveBeenCalledWith('club', 'tournament');
  });

  it('удаляет архив, афиши, логотипы и фото из S3 до каскадного удаления', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      id: 'org',
      streams: [{ id: 's0', slug: '' }, { id: 's1', slug: 'tournament' }],
    });
    mockPrisma.event.findMany.mockResolvedValue([
      { posterPath: 'images/event/draft.jpg', partnerLogoPath: null },
      { posterPath: null, partnerLogoPath: 'images/event-partner/logo.jpg' },
    ]);
    mockPrisma.athlete.findMany.mockResolvedValue([{ photoPath: 'images/athlete/one.jpg' }]);
    mockPrisma.venue.findMany.mockResolvedValue([{ overlayLogoPath: 'images/overlay/m/logo.webp', overlayBackgroundPath: null }]);
    const order: string[] = [];
    mockRecording.deleteRecordingsForStreams.mockImplementation(async () => { order.push('archive'); });
    mockS3.deleteObjects.mockImplementation(async (keys: string[]) => { order.push(...keys); });
    mockPrisma.organization.delete.mockImplementation(async () => { order.push('db'); });

    await service.deleteOrg('club');

    expect(mockRecording.deleteRecordingsForStreams).toHaveBeenCalledWith(['s0', 's1']);
    expect(order).toEqual(['archive', 'images/event/draft.jpg', 'images/event-partner/logo.jpg', 'images/athlete/one.jpg',
      'images/overlay/m/logo.webp', 'db']);
  });

  it('сохраняет строки организации, если удаление изображения из S3 не удалось', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org', streams: [] });
    mockPrisma.event.findMany.mockResolvedValue([{ posterPath: 'images/event/draft.jpg', partnerLogoPath: null }]);
    mockS3.deleteObjects.mockRejectedValue(new Error('S3 unavailable'));

    await expect(service.deleteOrg('club')).rejects.toThrow('S3 unavailable');
    expect(mockPrisma.organization.delete).not.toHaveBeenCalled();
  });

  it('restore (onModuleInit) передаёт recordingEnabled из БД в addStreamPaths', async () => {
    mockPrisma.stream.findMany.mockResolvedValue([
      { slug: 'a', ingestKey: 'k', recordingEnabled: false, org: { slug: 'club' } },
    ]);
    await service.onModuleInit();
    expect(mockMediamtx.addStreamPaths).toHaveBeenCalledWith('club', 'a', 'k', false);
  });
});
