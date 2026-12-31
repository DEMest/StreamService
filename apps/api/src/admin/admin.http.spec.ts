import { SessionAccessService } from '../auth/session-access.service';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

describe('Управление организациями в админке', () => {
  const jwt = new JwtService({ secret: 'admin-test' });
  const organization = { findMany: jest.fn(), update: jest.fn() };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: SessionAccessService, useValue: { check: jest.fn() } },
        AdminService,
        { provide: JwtService, useValue: jwt },
        { provide: PrismaService, useValue: { organization } },
      ],
    }).useMocker(() => ({})).compile();
    jest.spyOn(moduleRef.get(AdminService), 'onModuleInit').mockResolvedValue();
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    url = (await app.getUrl()) + '/v1/admin/orgs';
  });

  beforeEach(() => {
    organization.findMany.mockReset();
    organization.update.mockReset().mockImplementation(({ data }) => ({ slug: 'club', ...data }));
  });
  afterAll(() => app?.close());

  const headers = (role: string) => ({
    Authorization: `Bearer ${jwt.sign({ sub: 'user', role })}`, 'Content-Type': 'application/json',
  });
  const patch = (body: object, role = 'superadmin') => fetch(url + '/club', {
    method: 'PATCH', headers: headers(role), body: JSON.stringify(body),
  });

  describe('Помощник турниров', () => {
    beforeEach(() => {
      jest.replaceProperty(process, 'env', { ...process.env, DEEPSEEK_API_KEY: 'test-only' });
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(['org_admin', 'ad_manager'])('не разрешает %s читать и выдавать доступ', async role => {
      expect((await fetch(url, { headers: headers(role) })).status).toBe(403);
      expect((await patch({ studioAssistantEnabled: true }, role)).status).toBe(403);
      expect(organization.findMany).not.toHaveBeenCalled();
      expect(organization.update).not.toHaveBeenCalled();
    });

    it.each(['false', 'true', 1, null, {}])('отклоняет значение %j вместе с остальными изменениями',
      async studioAssistantEnabled => {
        expect((await patch({ studioAssistantEnabled, isActive: false })).status).toBe(400);
        expect(organization.update).not.toHaveBeenCalled();
      });

    it('показывает доступ без ключа в ответе и включает только помощника выбранной организации', async () => {
      organization.findMany.mockResolvedValue([{ slug: 'club', studioAssistantEnabled: false }]);
      const list = await fetch(url, { headers: headers('superadmin') });
      expect(await list.json()).toEqual([{ slug: 'club', studioAssistantEnabled: false, studioAssistantConfigured: true }]);
      expect(organization.findMany.mock.calls[0][0].select.studioAssistantEnabled).toBe(true);

      const response = await patch({ studioAssistantEnabled: true, studioAssistantConfigured: false });
      expect(await response.json()).toEqual({ slug: 'club', studioAssistantEnabled: true, studioAssistantConfigured: true });
      expect(organization.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { slug: 'club' }, data: { studioAssistantEnabled: true },
      }));
    });

    it('без ключа показывает сохранённый доступ и разрешает его только отключить', async () => {
      delete process.env.DEEPSEEK_API_KEY;
      organization.findMany.mockResolvedValue([{ slug: 'club', studioAssistantEnabled: true }]);
      const list = await fetch(url, { headers: headers('superadmin') });
      expect(await list.json()).toEqual([{ slug: 'club', studioAssistantEnabled: true, studioAssistantConfigured: false }]);
      expect((await patch({ studioAssistantEnabled: true, studioAssistantConfigured: true })).status).toBe(409);
      expect(organization.update).not.toHaveBeenCalled();
      const response = await patch({ studioAssistantEnabled: false });
      expect(await response.json()).toMatchObject({ studioAssistantEnabled: false, studioAssistantConfigured: false });
      expect(organization.update.mock.calls[0][0].data).toEqual({ studioAssistantEnabled: false });
    });
  });

  it.each(['org_admin', 'ad_manager'])('не разрешает %s менять срок', async role => {
    expect((await patch({ secretaryUntil: '2028-04-15' }, role)).status).toBe(403);
    expect(organization.update).not.toHaveBeenCalled();
  });

  it.each(['2027-02-29', '2028-04-31', '0000-01-01', '2028-1-2', '2028-02-29T12:00:00Z', '', 1, {}])(
    'отклоняет некорректную календарную дату %j', async secretaryUntil => {
      expect((await patch({ secretaryUntil })).status).toBe(400);
      expect(organization.update).not.toHaveBeenCalled();
    },
  );

  it('устанавливает срок до конца выбранного дня UTC и отключает подписку только по явному null', async () => {
    organization.findMany.mockResolvedValue([{ slug: 'club', secretaryUntil: null }]);
    await fetch(url, { headers: headers('superadmin') });
    expect(organization.findMany.mock.calls[0][0].select.secretaryUntil).toBe(true);

    const response = await patch({ secretaryUntil: '2028-02-29', ownerAccountId: 'other' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ secretaryUntil: '2028-03-01T00:00:00.000Z' });
    expect(organization.update).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { slug: 'club' }, data: { secretaryUntil: new Date('2028-03-01T00:00:00Z') },
    }));
    await patch({ isActive: false });
    expect(organization.update.mock.calls[1][0].data).toEqual({ isActive: false });
    await patch({ secretaryUntil: null });
    expect(organization.update.mock.calls[2][0].data).toEqual({ secretaryUntil: null });
  });
});
