import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { APP_CLIENT_HEADER, APP_CLIENT_VALUE } from './access-token';
import { AuthController } from './auth.controller';
import { AccountSessionsService } from './account-sessions.service';
import { SessionAccessService } from './session-access.service';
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
  const findOrg = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'test-me-secret' })],
      controllers: [AuthController],
      providers: [
        JwtAuthGuard, SessionAccessService,
        { provide: AccountSessionsService, useValue: {} },
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            $transaction(fn: (tx: unknown) => Promise<unknown>) { return fn(this); },
            $executeRaw: jest.fn(),
            user: { findUnique: findUser }, organization: { findUnique: findOrg.mockResolvedValue({ id: 'org-1' }) },
            orgSession: { create: jest.fn().mockResolvedValue({ id: 'org-session' }) },
            authRollout: { findFirst: jest.fn().mockResolvedValue(null) },
            mainAdminIdentity: { findUnique: jest.fn().mockResolvedValue(null) },
            staffSession: {
              deleteMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'web-session' }),
              update: async () => ({ id: 'web-session', user: await findUser() }),
              findUnique: async () => ({ user: { emailLoginRequired: false }, lastSeenAt: new Date() }),
            },
          },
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

  it('различает гостя и сессию без access, сохраняя статус 401 для обоих', async () => {
    const guest = await fetch(`${baseUrl}/v1/auth/me`);
    expect(guest.status).toBe(401);
    expect(guest.headers.get('x-session-refresh')).toBe('skip');
    expect(guest.headers.get('cache-control')).toContain('no-store');

    const expired = await fetch(`${baseUrl}/v1/auth/me`, { headers: { cookie: 'refresh_token=fixture' } });
    expect(expired.status).toBe(401);
    expect(expired.headers.has('x-session-refresh')).toBe(false);
  });

  it('не выдаёт код служебного кабинета гостю и организации', async () => {
    const url = baseUrl + '/v1/auth/panel-ticket';
    expect((await fetch(url, { method: 'POST' })).status).toBe(401);
    const headers = { cookie: `access_token=${await signAccess()}` };
    expect((await fetch(url, { method: 'POST', headers })).status).toBe(403);
  });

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

  it('служебный вход не заменяет сессию логином организации, обычный вход открывает Студию', async () => {
    const password = 'test-password';
    const org = { id: 'org-1', slug: 'club', isActive: true, passwordHash: await bcrypt.hash(password, 4) };
    findUser.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    findOrg.mockClear().mockResolvedValueOnce(org);
    const login = (staffOnly?: boolean) => fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: org.slug, password, staffOnly }),
    });

    const refused = await login(true);
    expect(refused.status).toBe(401);
    expect(refused.headers.has('set-cookie')).toBe(false);
    expect(findOrg).not.toHaveBeenCalled();

    const accepted = await login();
    expect(accepted.status).toBe(200);
    expect(accepted.headers.has('set-cookie')).toBe(true);
    await expect(accepted.json()).resolves.toMatchObject({ role: 'org_admin', orgId: org.id });
  });

  it.each(['superadmin', 'ad_manager'])('сохраняет служебную сессию для %s', async role => {
    const password = 'test-password';
    const user = { id: 'manager-1', login: 'manager', role, passwordHash: await bcrypt.hash(password, 4) };
    findUser.mockResolvedValueOnce(user);
    const response = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: user.login, password, staffOnly: true }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(true);
    await expect(response.json()).resolves.toMatchObject({ role });
  });

  it('мобильная сессия проходит login → refresh → me без cookies', async () => {
    const password = 'test-password';
    const user = { id: 'manager-1', login: 'manager', role: 'ad_manager', passwordHash: await bcrypt.hash(password, 4) };
    findUser.mockResolvedValueOnce(user).mockResolvedValueOnce(user);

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
    await expect(me.json()).resolves.toMatchObject({ sub: user.id, role: 'ad_manager' });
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
