import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from './jwt-auth.guard';

/**
 * Acceptance #130: один и тот же защищённый эндпоинт (/v1/auth/me)
 * отвечает и с cookie, и с Authorization Bearer.
 */
describe('GET /v1/auth/me — cookie и Bearer', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let baseUrl: string;
  const findUser = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test-me-secret' })],
      controllers: [AuthController],
      providers: [
        JwtAuthGuard,
        AuthService,
        {
          provide: PrismaService,
          useValue: { user: { findUnique: findUser } },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.use(cookieParser());
    configureApi(app);
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  async function signAccess() {
    return jwt.signAsync(
      { sub: 'u1', role: 'org_admin', orgId: 'org-1', orgSlug: 'club', type: 'access' },
      { expiresIn: '1h' },
    );
  }

  it('отвечает 200 с cookie access_token', async () => {
    const token = await signAccess();
    const res = await fetch(`${baseUrl}/v1/auth/me`, {
      headers: { cookie: `access_token=${token}` },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      sub: 'u1',
      role: 'org_admin',
      orgId: 'org-1',
    });
  });

  it('отвечает 200 с Authorization Bearer без cookie', async () => {
    const token = await signAccess();
    const res = await fetch(`${baseUrl}/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      sub: 'u1',
      role: 'org_admin',
      orgId: 'org-1',
    });
  });

  it('мобильная сессия проходит login → refresh → me без cookies', async () => {
    const password = 'test-password';
    const user = { id: 'manager-1', login: 'manager', role: 'ad_manager', passwordHash: await bcrypt.hash(password, 4) };
    findUser.mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, role: 'superadmin' });

    const login = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [APP_CLIENT_HEADER]: APP_CLIENT_VALUE },
      body: JSON.stringify({ login: user.login, password }),
    });
    expect(login.status).toBe(200);
    expect(login.headers.has('set-cookie')).toBe(false);
    const session = await login.json();
    expect(session).toMatchObject({ role: 'ad_manager', accessToken: expect.any(String), refreshToken: expect.any(String) });

    const refresh = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    expect(refresh.status).toBe(200);
    expect(refresh.headers.has('set-cookie')).toBe(false);
    const renewed = await refresh.json();
    expect(renewed.refreshToken).toEqual(expect.any(String));

    const me = await fetch(`${baseUrl}/v1/auth/me`, {
      headers: { Authorization: `Bearer ${renewed.accessToken}` },
    });
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toMatchObject({ sub: user.id, role: 'superadmin' });
  });

  it('сайт может обновить cookie без тела запроса при включённой валидации DTO', async () => {
    const user = { id: 'manager-1', login: 'manager', role: 'ad_manager' };
    findUser.mockResolvedValueOnce(user);
    const token = await jwt.signAsync({ sub: user.id, role: user.role, type: 'refresh' });

    const response = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `refresh_token=${token}`, [APP_CLIENT_HEADER]: APP_CLIENT_VALUE },
    });
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(true);
    await expect(response.json()).resolves.toEqual({ role: user.role, login: user.login, orgId: null });
  });
});
