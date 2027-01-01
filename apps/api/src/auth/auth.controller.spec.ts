import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

function req(headers: Record<string, string> = {}, cookies: Record<string, string> = {}) {
  return { headers, cookies } as any;
}

describe('AuthController', () => {
  let controller: AuthController;
  let auth: {
    login: jest.Mock;
    refresh: jest.Mock;
  };
  let res: { cookie: jest.Mock; clearCookie: jest.Mock };

  beforeEach(() => {
    auth = {
      login: jest.fn(),
      refresh: jest.fn(),
    };
    res = { cookie: jest.fn(), clearCookie: jest.fn() };
    controller = new AuthController(auth as unknown as AuthService);
  });

  it('login для сайта: cookies есть, токенов в body нет', async () => {
    auth.login.mockResolvedValue({
      accessToken: 'a1',
      refreshToken: 'r1',
      role: 'org_admin',
      login: 'club',
      orgId: 'org-1',
    });
    const body = await controller.login(req(), { login: 'club', password: 'x' }, res as any);
    expect(res.cookie).toHaveBeenCalledWith(
      'access_token',
      'a1',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'refresh_token',
      'r1',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(body).toEqual({ role: 'org_admin', login: 'club', orgId: 'org-1' });
    expect(body).not.toHaveProperty('accessToken');
    expect(body).not.toHaveProperty('refreshToken');
  });

  it('login с X-Client: app отдаёт токены в body без Set-Cookie', async () => {
    auth.login.mockResolvedValue({
      accessToken: 'a1',
      refreshToken: 'r1',
      role: 'org_admin',
      login: 'club',
      orgId: 'org-1',
    });
    const body = await controller.login(
      req({ 'x-client': 'app' }),
      { login: 'club', password: 'x' },
      res as any,
    );
    expect(body).toEqual({
      role: 'org_admin',
      login: 'club',
      orgId: 'org-1',
      accessToken: 'a1',
      refreshToken: 'r1',
    });
    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  it('refresh из body без X-Client всё равно отдаёт токены в JSON без Set-Cookie', async () => {
    auth.refresh.mockResolvedValue({
      accessToken: 'a2',
      refreshToken: 'r2',
      role: 'superadmin',
      login: 'admin',
    });
    const body = await controller.refresh(
      req(),
      { refreshToken: 'old-refresh' },
      res as any,
    );
    expect(auth.refresh).toHaveBeenCalledWith('old-refresh', true);
    expect(body).toMatchObject({ accessToken: 'a2', refreshToken: 'r2' });
    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  it('не расходует токен при неверном идентификаторе повтора', async () => {
    await expect(controller.refresh(req({ 'x-refresh-request': 'invalid' }),
      { refreshToken: 'from-body' }, res as any)).rejects.toThrow(BadRequestException);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('передаёт идентификатор повтора только для обновления приложения', async () => {
    const id = 'a'.repeat(43);
    auth.refresh.mockResolvedValue({ accessToken: 'a', refreshToken: 'r', role: 'account' });
    await controller.refresh(req({ 'x-refresh-request': id }), { refreshToken: 'app' }, res as any);
    expect(auth.refresh).toHaveBeenLastCalledWith('app', true, id);
    await controller.refresh(req({ 'x-refresh-request': id }, { refresh_token: 'web' }), {}, res as any);
    expect(auth.refresh).toHaveBeenLastCalledWith('web', false);
  });

  it('refresh только из cookie без X-Client — токенов в body нет, cookie обновляются', async () => {
    auth.refresh.mockResolvedValue({
      accessToken: 'a3',
      refreshToken: 'r3',
      role: 'superadmin',
      login: 'admin',
    });
    const body = await controller.refresh(
      req({}, { refresh_token: 'from-cookie' }),
      {},
      res as any,
    );
    expect(body).toEqual({ role: 'superadmin', login: 'admin', orgId: null });
    expect(body).not.toHaveProperty('accessToken');
    expect(res.cookie).toHaveBeenCalledWith(
      'access_token',
      'a3',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'refresh_token',
      'r3',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('refresh из cookie + X-Client: app — токенов в body всё равно нет', async () => {
    auth.refresh.mockResolvedValue({
      accessToken: 'a3',
      refreshToken: 'r3',
      role: 'superadmin',
      login: 'admin',
    });
    const body = await controller.refresh(
      req({ 'x-client': 'app' }, { refresh_token: 'from-cookie' }),
      {},
      res as any,
    );
    expect(body).toEqual({ role: 'superadmin', login: 'admin', orgId: null });
    expect(body).not.toHaveProperty('accessToken');
    expect(body).not.toHaveProperty('refreshToken');
  });

  it('refresh: cookie jar + body → берём body, токены в JSON без Set-Cookie', async () => {
    auth.refresh.mockResolvedValue({
      accessToken: 'a3',
      refreshToken: 'r3',
      role: 'superadmin',
      login: 'admin',
    });
    const body = await controller.refresh(
      req({}, { refresh_token: 'from-cookie' }),
      { refreshToken: 'from-body' },
      res as any,
    );
    expect(auth.refresh).toHaveBeenCalledWith('from-body', true);
    expect(body).toMatchObject({ accessToken: 'a3', refreshToken: 'r3' });
    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  it('refresh с не-строкой / слишком длинным body.refreshToken — 401, cookie не берём', async () => {
    await expect(
      controller.refresh(
        req({}, { refresh_token: 'from-cookie' }),
        { refreshToken: 123 as any },
        res as any,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      controller.refresh(
        req({}, { refresh_token: 'from-cookie' }),
        { refreshToken: 'x'.repeat(4097) },
        res as any,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      controller.refresh(
        req({}, { refresh_token: 'from-cookie' }),
        { refreshToken: '' },
        res as any,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('refresh без cookie и body — 401', async () => {
    await expect(
      controller.refresh(req(), {}, res as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
