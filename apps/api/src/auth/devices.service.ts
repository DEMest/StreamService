import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from './auth.service';
import { digest, EmailCodesService, secretToken } from './email-codes.service';
import { currentSession, deviceHash, LoginIdentityService } from './login-identity.service';
import { ended, lockSessionOwner, TRUST_DURATION, UNKNOWN_CLIENT } from './session-info';
import type { DevicesDto } from './devices.dto';
import type { VerifyCodeDto } from './email-login.dto';

type Db = Prisma.TransactionClient;
const select = { id: true, clientLabel: true, lastSeenAt: true } as const;

async function sessions(db: Db, user: JwtPayload) {
  const { subject, id } = currentSession(user);
  const expiresAt = { gt: new Date(Date.now()) };
  const rows = user.sessionId
    ? await db.accountSession.findMany({ where: { accountId: user.sub, expiresAt }, select: { ...select, deviceId: true, verifiedUntil: true } })
    : user.staffSessionId
      ? await db.staffSession.findMany({ where: { userId: user.sub, expiresAt }, select: { ...select, deviceId: true, verifiedUntil: true } })
      : (await db.orgSession.findMany({ where: { orgId: user.sub, expiresAt }, select }))
        .map(row => ({ ...row, deviceId: null as string | null, verifiedUntil: null as Date | null }));
  const current = rows.find(row => row.id === id);
  if (!current) ended();
  return { rows, current, subject };
}

function publicId(kind: 'session' | 'device', id: string) {
  return digest(kind + ':' + id);
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly db: PrismaService,
    private readonly codes: EmailCodesService,
    private readonly identities: LoginIdentityService,
  ) {}

  async list(user: JwtPayload): Promise<DevicesDto> {
    const { rows, current, subject } = await sessions(this.db, user);
    const trusted = await this.db.trustedDevice.findMany({
      where: { subject, expiresAt: { gt: new Date(Date.now()) } },
      select: { id: true, clientLabel: true, confirmedAt: true, expiresAt: true },
    });
    const dates = new Map(trusted.map(row => [row.id, row.expiresAt.toISOString()]));
    const linked = new Set(rows.map(row => row.deviceId));
    const devices: DevicesDto['devices'] = rows.map(row => ({
      id: publicId('session', row.id), clientLabel: row.clientLabel, lastSeenAt: row.lastSeenAt.toISOString(),
      detailsPending: row.clientLabel === UNKNOWN_CLIENT || undefined,
      verifiedUntil: row.verifiedUntil?.toISOString(),
      active: true, current: current.id === row.id, trustedUntil: dates.get(row.deviceId),
    }));
    for (const row of trusted) {
      if (!linked.has(row.id)) devices.push({
        id: publicId('device', row.id), clientLabel: row.clientLabel, lastSeenAt: row.confirmedAt.toISOString(),
        active: false, current: false, trustedUntil: row.expiresAt.toISOString(),
      });
    }
    devices.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.localeCompare(a.lastSeenAt));
    return { devices };
  }

  async revoke(user: JwtPayload, target?: string) {
    await this.db.$transaction(async tx => {
      await lockSessionOwner(tx, currentSession(user).subject);
      const { rows, current, subject } = await sessions(tx, user);
      const selected = rows.find(row => row.id !== current.id && publicId('session', row.id) === target);
      if (target && !selected) {
        const saved = await tx.trustedDevice.findMany({ where: { subject }, select: { id: true } });
        const orphan = saved.find(row => publicId('device', row.id) === target && !rows.some(s => s.deviceId === row.id));
        if (!orphan) throw new NotFoundException('Устройство не найдено');
        await tx.trustedDevice.deleteMany({ where: { subject, id: orphan.id } });
        return;
      }

      const id = selected?.id ?? { not: current.id };
      if (user.sessionId) await tx.accountSession.deleteMany({ where: { accountId: user.sub, id } });
      else if (user.staffSessionId) await tx.staffSession.deleteMany({ where: { userId: user.sub, id } });
      else await tx.orgSession.deleteMany({ where: { orgId: user.sub, id } });

      if (selected) {
        if (selected.deviceId && selected.deviceId !== current.deviceId) {
          await tx.trustedDevice.deleteMany({ where: { subject, id: selected.deviceId } });
        }
      } else {
        const keep = current.deviceId ? { not: current.deviceId } : undefined;
        await tx.trustedDevice.deleteMany({ where: { subject, id: keep } });
        await tx.emailChallenge.deleteMany({ where: { subject, purpose: 'login' } });
        if (!user.accountId) {
          // Токены старой версии не ссылаются на строки, которые мы только что удалили.
          const name = 'sessions:' + subject;
          await tx.authRollout.upsert({ where: { name }, update: {}, create: { name } });
        }
      }
    });
  }

  async forget(user: JwtPayload) {
    await this.db.$transaction(async tx => {
      await lockSessionOwner(tx, currentSession(user).subject);
      const { subject, current } = await sessions(tx, user);
      if (current.deviceId) {
        await tx.trustedDevice.deleteMany({ where: { id: current.deviceId, subject } });
      }
    });
  }

  // Истёк только срок подтверждения. Проверяем refresh без выпуска новых токенов
  // и без допуска к любым другим действиям до ввода кода.
  private async expired(user: JwtPayload) {
    const { subject, id } = currentSession(user);
    const expiresAt = { gt: new Date() };
    const select = { verifiedUntil: true };
    const row = user.sessionId && user.accountId === user.sub && user.jti
      ? await this.db.accountSession.findUnique({
        where: { id, accountId: user.sub, refreshNonce: user.jti, expiresAt }, select,
      })
      : user.staffSessionId && await this.db.staffSession.findUnique({
        where: { id, userId: user.sub, user: { role: user.role }, expiresAt }, select,
      });
    if (!row?.verifiedUntil) ended();
    if (row.verifiedUntil.getTime() > Date.now()) throw new BadRequestException('Сессия ещё подтверждена');
    const identity = await this.identities.identity(await this.identities.read(subject));
    return { id, verifiedUntil: row.verifiedUntil, identity };
  }

  async recheck(user: JwtPayload) {
    const { id, identity } = await this.expired(user);
    return this.codes.issue({
      purpose: 'resume', client: id, subject: identity.subject, credential: identity.credential,
      email: identity.email, details: {},
    });
  }

  async resendCheck(user: JwtPayload, challengeId: string) {
    const { id } = await this.expired(user);
    return this.codes.resend(challengeId, id, 'resume');
  }

  async resume(user: JwtPayload, input: VerifyCodeDto) {
    const { id, verifiedUntil, identity } = await this.expired(user);
    const code = await this.codes.consume(input.challengeId, input.code, id, 'resume');
    if (code.subject !== identity.subject || code.credential !== identity.credential) ended();
    const data = { verifiedUntil: new Date(Date.now() + TRUST_DURATION), deviceId: null };
    const where = { id, verifiedUntil, expiresAt: { gt: new Date() } };
    const updated = user.sessionId
      ? await this.db.accountSession.updateMany({ where: { ...where, accountId: user.sub, refreshNonce: user.jti }, data })
      : await this.db.staffSession.updateMany({ where: { ...where, userId: user.sub }, data });
    if (!updated.count) ended();
    return { ok: true };
  }

  private async renewable(user: JwtPayload) {
    const { subject, current } = await sessions(this.db, user);
    if (!current.deviceId || user.role === 'superadmin') throw new BadRequestException('Устройство не доверенное');
    const identity = await this.identities.identity(await this.identities.read(subject));
    const device = await this.db.trustedDevice.findUnique({
      where: { id: current.deviceId, subject, credential: identity.credential, expiresAt: { gt: new Date() } },
    });
    if (!device || !identity.canTrust) throw new BadRequestException('Подтвердите новый вход');
    return { identity, current, device };
  }

  async renew(user: JwtPayload) {
    const { identity, current, device } = await this.renewable(user);
    return this.codes.issue({
      purpose: 'device', client: current.id, subject: identity.subject, credential: identity.credential,
      email: identity.email, details: { deviceId: device.id },
    });
  }

  async resend(user: JwtPayload, challengeId: string) {
    const { current } = await this.renewable(user);
    return this.codes.resend(challengeId, current.id, 'device');
  }

  async confirm(user: JwtPayload, input: VerifyCodeDto, req: Request) {
    const { identity, current, device } = await this.renewable(user);
    const result = await this.codes.consume(input.challengeId, input.code, current.id, 'device');
    if (result.credential !== identity.credential || (result.details as { deviceId: string }).deviceId !== device.id) ended();

    const token = secretToken();
    const verifiedUntil = new Date(Date.now() + TRUST_DURATION);
    await this.db.$transaction(async tx => {
      const where = { id: current.id, deviceId: device.id };
      const updated = user.sessionId
        ? await tx.accountSession.updateMany({ where: { ...where, accountId: user.sub }, data: { verifiedUntil } })
        : await tx.staffSession.updateMany({ where: { ...where, userId: user.sub }, data: { verifiedUntil } });
      if (!updated.count) ended();
      const changed = await tx.trustedDevice.updateMany({
        where: { id: device.id, subject: identity.subject, secretHash: device.secretHash },
        data: { expiresAt: verifiedUntil, confirmedAt: new Date(), secretHash: deviceHash(req, token) },
      });
      if (!changed.count) ended();
    });
    return token;
  }
}
