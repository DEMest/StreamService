import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

describe('Подписка на «Секретарь» в админке', () => {
  const jwt = new JwtService({ secret: 'admin-test' });
  const organization = { findMany: jest.fn(), update: jest.fn() };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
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
    organization.update.mockReset().mockImplementation(({ data }) => ({ slug: 'club', ...data }));
  });
  afterAll(() => app?.close());

  const headers = (role: string) => ({
    Authorization: `Bearer ${jwt.sign({ sub: 'user', role })}`, 'Content-Type': 'application/json',
  });
  const patch = (body: object, role = 'superadmin') => fetch(url + '/club', {
    method: 'PATCH', headers: headers(role), body: JSON.stringify(body),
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
