import { Prisma, PrismaClient } from '@prisma/client';
import { MailService } from '../notify/mail.service';
import { normalizeAccountPublicId } from './account-public-id';
import { emailKeyConfigured } from './email-codes.service';
import { LEGACY_ACCOUNT_DOMAIN } from './legacy-account';

type Db = Prisma.TransactionClient;
const real = { NOT: { email: { endsWith: LEGACY_ACCOUNT_DOMAIN } } };
const verified = { emailVerifiedAt: { not: null } };
const technical = { email: { endsWith: LEGACY_ACCOUNT_DOMAIN } };
const admin = { user: { role: 'superadmin' } };
const switched = async (tx: Db, name: string) => !!await tx.authRollout.findUnique({ where: { name } });
const mailReady = () => new MailService().canSendToRecipient();

async function busy(tx: Db) {
  return !!(await tx.stream.findFirst({
    where: { OR: [{ isLive: true }, { broadcasts: { some: { endedAt: null } } }] }, select: { id: true },
  }) || await tx.recording.findFirst({ where: { status: 'processing' }, select: { id: true } }));
}

// Команда без аргументов всегда работает в read-only транзакции. Не выводим
// названия флагов отдельных пользователей, логины, адреса и ключи.
export function readiness(db: PrismaClient) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const count = (where: Prisma.OrganizationWhereInput) => tx.organization.count({ where });
    return {
      configured: { emailKey: emailKeyConfigured(), smtp: mailReady() },
      liveOrProcessing: await busy(tx),
      registrations: await switched(tx, 'accounts'),
      organizationsEnabled: await switched(tx, 'organizations'),
      serverSessionsOnly: await switched(tx, 'sessions'),
      paused: await switched(tx, 'paused'),
      staff: {
        mainAssigned: !!await tx.mainAdminIdentity.count({ where: admin }),
        total: await tx.user.count(),
        confirmed: await tx.user.count({ where: verified }),
        protected: await tx.user.count({ where: { ...verified, emailLoginRequired: true } }),
      },
      profiles: {
        total: await tx.account.count({ where: real }),
        confirmed: await tx.account.count({ where: { ...real, ...verified } }),
        protected: await tx.account.count({ where: { ...real, ...verified, emailLoginRequired: true } }),
      },
      organizations: {
        total: await count({}),
        unassigned: await count({ ownerAccountId: null }),
        technical: await count({ ownerAccount: technical }),
        verified: await count({ ownerAccount: { ...real, ...verified } }),
        unverified: await count({ ownerAccount: { ...real, emailVerifiedAt: null } }),
        shared: await count({ legacyLoginEnabled: true }),
        invitations: await tx.ownerInvitation.count({ where: { expiresAt: { gt: new Date() } } }),
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

class RolloutError extends Error {}

export async function applyRollout(db: PrismaClient, [action, ...args]: string[]) {
  if (action !== 'profiles' && action !== 'sessions' && args.length) throw new RolloutError('Лишние аргументы');
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('auth-rollout'))`;
    const mark = async (name: string) => {
      await tx.authRollout.upsert({ where: { name }, update: {}, create: { name } });
    };
    if (action === 'pause') return mark('paused');
    if (!emailKeyConfigured() || !mailReady()) throw new RolloutError('Проверьте ключ и конфигурацию SMTP');
    if (action === 'resume') {
      await tx.authRollout.deleteMany({ where: { name: 'paused' } });
      return;
    }
    if (await switched(tx, 'paused')) throw new RolloutError('Подключение новых групп на паузе');
    if (await busy(tx)) throw new RolloutError('Идёт эфир, открыта запись или продолжается обработка');
    if (action === 'registrations') return mark('accounts');
    if (action === 'organizations') {
      if (!await switched(tx, 'accounts')) throw new RolloutError('Сначала защитите новые регистрации');
      return mark('organizations');
    }
    if (action === 'sessions') {
      if (args.length === 1 && args[0] === 'all') return mark('sessions');
      if (args.length === 2 && args[0] === 'org') {
        const org = await tx.organization.findUnique({ where: { slug: args[1] }, select: { id: true } });
        if (org) return mark('sessions:org:' + org.id);
      }
      throw new RolloutError('Ожидается sessions org <slug> или sessions all');
    }
    if (action === 'profiles' && args.length) {
      const ids = [...new Set(args.map(raw => {
        const id = normalizeAccountPublicId(raw);
        if (!id) throw new RolloutError('Некорректный ID профиля');
        return id;
      }))];
      const accounts = await tx.account.updateManyAndReturn({
        where: { publicId: { in: ids }, ...verified, ...real },
        data: { emailLoginRequired: true }, select: { id: true },
      });
      if (accounts.length !== ids.length) throw new RolloutError('Проверьте наличие профилей и подтверждение почты');
      await tx.accountSession.deleteMany({
        where: { accountId: { in: accounts.map(row => row.id) }, verifiedUntil: null },
      });
      return;
    }
    throw new RolloutError('Ожидается report, pause, resume, profiles <ID>…, registrations, organizations или sessions');
  });
}

if (require.main === module) {
  const db = new PrismaClient();
  const args = process.argv.slice(2);
  const run = async () => {
    if (args.length && !(args.length === 1 && args[0] === 'report')) await applyRollout(db, args);
    console.log(JSON.stringify(await readiness(db), null, 2));
  };
  run().catch((error: unknown) => {
    console.error(error instanceof RolloutError ? error.message : 'Проверьте соединение и состояние миграций');
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}
