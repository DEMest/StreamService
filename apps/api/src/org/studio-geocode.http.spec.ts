import { SessionAccessService } from '../auth/session-access.service';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import axios from 'axios';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { StudioEventAccess } from './studio-event-access';
import { StudioGeocodeController } from './studio-geocode.controller';
import { StudioGeocodeService } from './studio-geocode.service';

describe('геокодирование в Студии через HTTP', () => {
  const providerUrl = 'http://photon.test/api';
  const originalUrl = process.env.GEOCODER_URL;
  const upstream = jest.spyOn(axios, 'get');
  const organization = { findUnique: jest.fn() };
  let app: INestApplication;
  let base: string;
  let organizerToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'studio-geocode-test' })],
      controllers: [StudioGeocodeController],
      providers: [{ provide: SessionAccessService, useValue: { check: jest.fn() } }, StudioEventAccess, StudioGeocodeService, { provide: PrismaService, useValue: { organization } }],
    }).compile();
    const jwt = moduleRef.get(JwtService);
    organizerToken = jwt.sign({ sub: 'studio', orgId: 'studio', role: 'org_admin' });
    viewerToken = jwt.sign({ sub: 'viewer', role: 'viewer' });
    app = moduleRef.createNestApplication({ logger: false });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(() => {
    process.env.GEOCODER_URL = providerUrl;
    upstream.mockReset();
    organization.findUnique.mockReset().mockResolvedValue({ id: 'studio' });
  });

  afterAll(async () => {
    if (originalUrl === undefined) delete process.env.GEOCODER_URL;
    else process.env.GEOCODER_URL = originalUrl;
    upstream.mockRestore();
    await app?.close();
  });

  function geocode(q: string, token?: string) {
    return fetch(`${base}/v1/org/geo/geocode?${new URLSearchParams({ q })}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  }

  it('разрешает поиск только действующему организатору и проверяет адрес до запроса к Photon', async () => {
    expect((await geocode('Новосибирск')).status).toBe(401);
    expect((await geocode('Новосибирск', viewerToken)).status).toBe(403);
    expect((await geocode('  ', organizerToken)).status).toBe(400);
    organization.findUnique.mockResolvedValueOnce(null);
    expect((await geocode('Новосибирск', organizerToken)).status).toBe(404);
    expect(organization.findUnique).toHaveBeenCalledWith({ where: { id: 'studio', isActive: true }, select: { id: true } });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('возвращает подпись места и координаты в порядке lat/lng', async () => {
    upstream.mockResolvedValueOnce({ data: { features: [
      {
        geometry: { type: 'Point', coordinates: [82.93, 55.02] },
        properties: { street: 'Спортивная', housenumber: '1', city: 'Новосибирск', country: 'Россия' },
      },
      { geometry: { type: 'Point', coordinates: [190, 55] }, properties: { city: 'Мимо' } },
    ] } });
    const response = await geocode(' Новосибирск, Спортивная 1 ', organizerToken);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ label: 'Спортивная 1, Новосибирск, Россия', lat: 55.02, lng: 82.93 }]);
    expect(upstream).toHaveBeenCalledWith(providerUrl, expect.objectContaining({
      params: { q: 'Новосибирск, Спортивная 1', limit: 5 }, timeout: 3000,
    }));
  });

  it('различает пустой ответ и недоступность геокодера', async () => {
    upstream.mockResolvedValueOnce({ data: { features: [] } });
    expect(await (await geocode('Нет такого адреса', organizerToken)).json()).toEqual([]);

    delete process.env.GEOCODER_URL;
    const unconfigured = await geocode('Новосибирск', organizerToken);
    expect(unconfigured.status).toBe(503);
    expect(await unconfigured.json()).toMatchObject({ code: 'GEOCODER_UNAVAILABLE' });
    expect(upstream).toHaveBeenCalledTimes(1);

    process.env.GEOCODER_URL = providerUrl;
    upstream.mockRejectedValueOnce(new Error('timeout'));
    const unavailable = await geocode('Новосибирск', organizerToken);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'GEOCODER_UNAVAILABLE' });
  });
});
