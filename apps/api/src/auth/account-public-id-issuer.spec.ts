import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Registry } from 'prom-client';
import * as ids from './account-public-id';
import { AccountPublicIdIssuer } from './account-public-id-issuer';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const createdAt = new Date('2026-03-01T10:00:00Z');

describePostgres('Выдача публичных ID в PostgreSQL', () => {
  const schema = `public_id_${randomUUID().replaceAll('-', '')}`;
  let prisma: PrismaClient;
  let metrics: Registry;
  let issuer: AccountPublicIdIssuer;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
  });

  beforeEach(() => {
    metrics = new Registry();
    issuer = new AccountPublicIdIssuer(prisma, metrics);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await prisma.$disconnect();
    }
  });

  function account(publicId?: string) {
    return prisma.account.create({
      data: {
        email: `${randomUUID()}@example.test`, passwordHash: 'stub', displayName: 'Зритель', createdAt, publicId,
      },
    });
  }

  function fixedRetrySerial() {
    const generate = ids.generateAccountPublicId;
    jest.spyOn(ids, 'generateAccountPublicId').mockImplementation((country, date, serial = 1234567) =>
      generate(country, date, serial));
  }

  it('при одновременных запросах возвращает один номер и резервирует только его', async () => {
    const { id } = await account();
    const before = await prisma.accountPublicIdReservation.count();
    const numbers = await Promise.all(Array.from({ length: 8 }, (_, i) => issuer.ensure(id, '051', i)));
    expect(new Set(numbers).size).toBe(1);
    expect(numbers[0]).toMatch(/^0511126000000[0-7]\d$/);
    expect(await issuer.ensure(id, '643')).toBe(numbers[0]);
    expect(await prisma.accountPublicIdReservation.count()).toBe(before + 1);
    expect(await prisma.accountPublicIdReservation.findUnique({ where: { publicId: numbers[0] } })).toBeTruthy();
  });

  it('при совпадении номеров у разных людей повторяет выдачу только для одного из них', async () => {
    const a = await account();
    const b = await account();
    fixedRetrySerial();
    const numbers = await Promise.all([issuer.ensure(a.id, '643', 4827193), issuer.ensure(b.id, '643', 4827193)]);
    expect(numbers).toContain('643112648271930');
    expect(numbers[0]).not.toBe(numbers[1]);
    expect(await metrics.metrics()).toContain('account_public_id_collisions_total 1');
    expect(await metrics.metrics()).toContain('account_public_id_errors_total 0');
  });

  it('при параллельном заполнении только один процесс учитывает выдачу в отчёте', async () => {
    const { id } = await account();
    const attempts = await Promise.all(Array.from({ length: 8 }, (_, serial) =>
      issuer.issueIfMissing(id, '000', createdAt, serial)));
    const stored = await prisma.account.findUniqueOrThrow({ where: { id } });
    expect(attempts.filter(Boolean)).toEqual([stored.publicId]);
    expect(await issuer.issueIfMissing(id, '000', createdAt, 10)).toBeNull();
    expect(await issuer.ensure(id, '051')).toBe(stored.publicId);
  });

  it('при одновременном переносе и выборе страны сохраняет заготовку и резервирует только победителя', async () => {
    const { id } = await account();
    const serial = 1379246;
    await prisma.accountIdBackfill.create({ data: { accountId: id, serial } });
    const before = await prisma.accountPublicIdReservation.count();
    const [chosen, backfilled] = await Promise.all([issuer.ensure(id, '051'), issuer.ensure(id, '000', serial)]);
    expect(chosen).toBe(backfilled);
    expect(['051', '000'].map(code => ids.generateAccountPublicId(code, createdAt, serial))).toContain(chosen);
    expect(await prisma.accountPublicIdReservation.count()).toBe(before + 1);
  });

  it('после удаления аккаунта отклоняет старый номер и сохраняет резерв без владельца', async () => {
    const publicId = '000112648271939';
    const first = await account(publicId);
    const reservations = prisma.accountPublicIdReservation;
    await prisma.account.delete({ where: { id: first.id } });
    expect(await reservations.findUnique({ where: { publicId } })).toEqual({ publicId });
    await expect(reservations.delete({ where: { publicId } })).rejects.toThrow('Резерв публичного ID');
    const second = await account();
    fixedRetrySerial();
    expect(await issuer.ensure(second.id, '000', 4827193)).not.toBe(publicId);
    expect(await metrics.metrics()).toContain('account_public_id_collisions_total 1');
  });

  it('при прямой записи отклоняет служебный ID, неверную контрольную цифру и чужой год', async () => {
    for (const publicId of ['000000000000000', '643112648271931', '000110000000007']) {
      await expect(account(publicId)).rejects.toThrow('Account_publicId_format');
    }
  });

  it('запрещает смену и очистку выданного номера даже при прямой записи', async () => {
    const { id } = await account('051112648271931');
    for (const publicId of [null, ids.generateAccountPublicId('051', createdAt, 9876543)]) {
      await expect(prisma.account.update({ where: { id }, data: { publicId } })).rejects.toThrow('Нельзя заменить');
    }
    expect(await issuer.ensure(id, '000')).toBe('051112648271931');
  });

  it('ограничивает число попыток и после ошибки оставляет аккаунт без номера', async () => {
    const taken = ids.generateAccountPublicId('004', createdAt, 9999999);
    await account(taken);
    const { id } = await account();
    const generate = jest.spyOn(ids, 'generateAccountPublicId').mockReturnValue(taken);
    await expect(issuer.ensure(id, '004')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(generate).toHaveBeenCalledTimes(10);
    expect(await metrics.metrics()).toContain('account_public_id_collisions_total 10');
    expect(await metrics.metrics()).toContain('account_public_id_errors_total 1');
    expect(await prisma.account.findUnique({ where: { id } })).toMatchObject({ publicId: null });
  });

  it('не повторяет запись при конфликте почты', async () => {
    const { id } = await account();
    const conflict = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002', meta: { target: ['email'] }, clientVersion: Prisma.prismaVersion.client,
    });
    const update = jest.spyOn(prisma.account, 'updateMany').mockRejectedValue(conflict);
    await expect(issuer.ensure(id, '643')).rejects.toBe(conflict);
    expect(update).toHaveBeenCalledTimes(1);
    expect(await metrics.metrics()).toContain('account_public_id_collisions_total 0');
    expect(await metrics.metrics()).toContain('account_public_id_errors_total 1');
  });
});
