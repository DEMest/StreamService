import { UnauthorizedException } from '@nestjs/common';
import { AccountSessionsService } from './account-sessions.service';
import type { JwtPayload } from './auth.service';

describe('Повтор обновления сессии после потери ответа', () => {
  const payload: JwtPayload = {
    type: 'refresh', sub: 'a', accountId: 'a', sessionId: 's', role: 'account', jti: 'old',
  };
  const id = 'a'.repeat(43);

  function setup() {
    const row = {
      id: 's', accountId: 'a', refreshNonce: 'old', expiresAt: new Date(Date.now() + 60000),
      account: { email: 'a@example.org', emailVerifiedAt: new Date(), organizations: [], studioAccess: [] },
    };
    const accountSession = {
      findUnique: jest.fn(async () => ({ ...row })),
      updateMany: jest.fn(async ({ where, data }) => {
        if (where.refreshNonce !== row.refreshNonce) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    };
    const jwt = { signAsync: async (claims: JwtPayload) => claims.jti ?? 'access' };
    const service = new AccountSessionsService({ accountSession } as any, jwt as any);
    return { service, row, accountSession };
  }

  it('возвращает текущий nonce без продления и отклоняет чужой или устаревший повтор', async () => {
    const { service, row, accountSession } = setup();
    const first = await service.refresh(payload, id);
    expect(first.refreshToken).not.toBe(payload.jti);
    expect(await service.refresh(payload, id)).toEqual(first);
    expect(accountSession.updateMany).toHaveBeenCalledTimes(1);
    await expect(service.refresh(payload, 'b'.repeat(43))).rejects.toThrow(UnauthorizedException);
    await expect(service.refresh(payload)).rejects.toThrow(UnauthorizedException);
    await service.refresh({ ...payload, jti: row.refreshNonce }, 'c'.repeat(43));
    await expect(service.refresh(payload, id)).rejects.toThrow(UnauthorizedException);
  });

  it('разрешает только одну ротацию при параллельных повторах', async () => {
    const { service } = setup();
    const [a, b] = await Promise.all([service.refresh(payload, id), service.refresh(payload, id)]);
    expect(a).toEqual(b);
  });

  it('ограничивает время повтора и сохраняет одноразовые токены браузера', async () => {
    const { service, row } = setup();
    await service.refresh(payload, id);
    row.expiresAt = new Date(row.expiresAt.getTime() - 11 * 60_000);
    await expect(service.refresh(payload, id)).rejects.toThrow(UnauthorizedException);
    const browser = setup().service;
    await browser.refresh(payload);
    await expect(browser.refresh(payload)).rejects.toThrow(UnauthorizedException);
    await expect(browser.refresh(payload, id)).rejects.toThrow(UnauthorizedException);
  });
});
