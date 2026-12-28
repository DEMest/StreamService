import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { configureStudioAssistant } from './main';
import { StudioAssistantModule } from './studio-assistant.module';

describe('Отдельное HTTP-приложение помощника', () => {
  const secret = 'test-only';
  const jwt = new JwtService({ secret });
  const claims = { sub: 'club', orgId: 'club', role: 'org_admin', orgSessionId: 'direct' };
  const token = jwt.sign(claims);
  const chat = '/v1/org/events/assistant/chat';
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    organization: { findUnique: jest.fn().mockResolvedValue({ studioAssistantEnabled: true }) },
    studioAssistantChat: { findUnique: jest.fn().mockResolvedValue(null) },
    studioAssistantSession: { findMany: jest.fn().mockResolvedValue([]) },
    authRollout: { findFirst: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue({ emailLoginRequired: false }) },
    orgSession: { findUnique: jest.fn().mockResolvedValue({ id: 'direct', lastSeenAt: new Date() }) },
    accountSession: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    jest.replaceProperty(process, 'env', { ...process.env, JWT_SECRET: secret, DEEPSEEK_API_KEY: 'test-only' });
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('Unexpected request'));
    const moduleRef = await Test.createTestingModule({ imports: [StudioAssistantModule] })
      .overrideProvider(PrismaService).useValue(prisma).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureStudioAssistant(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  it('проверяет доступность таблицы чата и скрывает детали ошибок БД', async () => {
    const response = await fetch(base + '/health');
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(prisma.$queryRaw).toHaveBeenCalledWith(['SELECT 1 FROM "StudioAssistantChat" LIMIT 0']);
    expect(prisma.$queryRaw).toHaveBeenCalledWith(['SELECT 1 FROM "StudioAssistantSession" LIMIT 0']);
    expect(prisma.$queryRaw).toHaveBeenCalledWith(['SELECT "canUseAssistant" FROM "ExecutorEvent", "StudioExecutorChat" LIMIT 0']);
    prisma.$queryRaw.mockRejectedValueOnce(new Error('private database details'));
    const unavailable = await fetch(base + '/health');
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain('private database details');
  });

  it.each([
    ['GET', '/v1/org/events/assistant/status'], ['POST', '/v1/org/events/assistant'],
    ['POST', '/v1/org/events/drafts'], ['POST', '/v1/auth/login'], ['GET', '/v1/openapi.json'],
    ['GET', '/socket.io/'], ['DELETE', chat],
  ])('не публикует %s %s', async (method, path) => {
    const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(404);
  });

  it('отклоняет запросы без сессии, с другой подписью, refresh JWT или без организации', async () => {
    const guest = await fetch(base + chat);
    expect(guest.status).toBe(401);
    expect(guest.headers.get('X-Session-Refresh')).toBe('skip');
    for (const invalid of [
      jwt.sign(claims, { secret: 'other' }), jwt.sign({ ...claims, type: 'refresh' }),
      jwt.sign({ ...claims, orgId: undefined }),
    ]) {
      expect((await fetch(base + chat, { headers: { Authorization: `Bearer ${invalid}` } })).status).toBe(401);
    }
  });

  it('отделяет личный маршрут исполнителя от входа организации', async () => {
    const status = base + chat + '/sessions/tournament/cup/status';
    expect((await fetch(status)).status).toBe(401);
    expect((await fetch(status, { headers: { Cookie: 'access_token=' + token } })).status).toBe(403);
  });

  it('проверяет сессию аккаунта в БД даже для JWT с ролью организатора', async () => {
    const revoked = jwt.sign({ ...claims, sub: 'owner', accountId: 'owner', sessionId: 'revoked' });
    const response = await fetch(base + chat, { headers: { Cookie: `access_token=${revoked}` } });
    expect(response.status).toBe(401);
    expect(prisma.accountSession.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'revoked' } }));
  });

  it('проверяет прямой вход организации в общей базе с API', async () => {
    prisma.orgSession.findUnique.mockResolvedValueOnce(null);
    const response = await fetch(base + chat, { headers: { Cookie: `access_token=${token}` } });
    expect(response.status).toBe(401);
  });

  it.each(['superadmin', 'ad_manager', 'viewer'])('запрещает чтение и запись роли %s', async role => {
    const headers = { Authorization: `Bearer ${jwt.sign({ ...claims, role })}` };
    for (const method of ['GET', 'POST']) {
      expect((await fetch(base + chat, { method, headers })).status).toBe(403);
    }
  });

  it('читает cookie основного API и проверяет подключение помощника до выдачи чата', async () => {
    const headers = { Cookie: `access_token=${token}` };
    prisma.organization.findUnique.mockResolvedValueOnce({ studioAssistantEnabled: false });
    expect((await fetch(base + chat, { headers })).status).toBe(403);
    const response = await fetch(base + chat, { headers });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ orgId: 'club', messages: [], version: 0 });
  });

  it('валидирует тело POST с Bearer по общим правилам API до вызова модели', async () => {
    const response = await fetch(base + chat, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedOrgId: 'club', version: 0, prompt: 'Вопрос', section: 'unknown' }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'section' }] });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('показывает список диалогов организации без истории и без вызова модели', async () => {
    const response = await fetch(base + chat + '/sessions', { headers: { Cookie: `access_token=${token}` } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual([]);
    const [query] = prisma.studioAssistantSession.findMany.mock.calls[0];
    expect(query.where).toEqual({ orgId: 'club' });
    expect(query.select).not.toHaveProperty('messages');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it.each(['', 'version=0', 'expectedOrgId=club', 'expectedOrgId=club&version=', 'expectedOrgId=club&version=-1'])(
    'не удаляет диалог с некорректным запросом "%s"', async query => {
      const response = await fetch(`${base}${chat}/sessions/legacy?${query}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    },
  );
});
