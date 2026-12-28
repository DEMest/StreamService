import { BadRequestException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { EmailChallenge, Prisma } from '@prisma/client';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthMetrics } from './auth.metrics';
import { codeLetter, CodePurpose } from './code-letter';
import { lockSessionOwner } from './session-info';
import { LEGACY_ACCOUNT_DOMAIN } from './legacy-account';

const MINUTE = 60_000;
const WINDOW = 15 * MINUTE;
const VALID_FOR = 5 * MINUTE;

export function secretToken() {
  return randomBytes(32).toString('base64url');
}

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function emailKeyConfigured() {
  const secret = process.env.AUTH_EMAIL_SECRET;
  return !!secret && Buffer.byteLength(secret) >= 32 && secret !== process.env.JWT_SECRET;
}

export function proof(...values: unknown[]) {
  const secret = process.env.AUTH_EMAIL_SECRET;
  if (!secret || !emailKeyConfigured()) {
    throw new ServiceUnavailableException('Подтверждение почты временно недоступно');
  }
  return createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
}

export function maskAddress(email: string) {
  const [name, domain] = email.split('@');
  return name.slice(0, 1) + '***@' + domain;
}

function waitUntil(time: number): never {
  const seconds = Math.max(1, Math.ceil((time - Date.now()) / 1000));
  throw new HttpException({
    statusCode: 429, code: 'EMAIL_CODE_LIMIT', retryAfter: seconds,
    message: `Повторите попытку через ${seconds} сек.`,
  }, 429);
}

function invalidCode(): never {
  throw new BadRequestException('Проверьте код и срок его действия');
}

export interface CodeRequest {
  purpose: CodePurpose;
  email: string;
  subject: string;
  client: string;
  credential: string;
  details: Prisma.InputJsonObject;
}

// Два ключа защищают общий лимит и при смене адреса, и при разных аккаунтах
// на одном адресе. Порядок взятия блокировок одинаков у всех реплик.
async function throttle(tx: Prisma.TransactionClient, request: Pick<CodeRequest, 'subject' | 'email'>, sending: boolean) {
  const target = proof('recipient', request.email);
  const subject = proof('subject', request.subject);
  for (const key of [target, subject].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  const events = await tx.emailCodeEvent.findMany({
    where: { createdAt: { gt: new Date(Date.now() - WINDOW) }, OR: [{ target }, { subject }] },
    orderBy: { createdAt: 'asc' },
  });
  for (const group of [events.filter(e => e.target === target), events.filter(e => e.subject === subject)]) {
    const errors = group.filter(e => e.failed);
    const sent = group.filter(e => !e.failed);
    if (errors.length >= 5) waitUntil(errors[0].createdAt.getTime() + WINDOW);
    if (sending && sent.length >= 5) waitUntil(sent[0].createdAt.getTime() + WINDOW);
  }
  return { target, subject, createdAt: new Date() };
}

function codeMac(id: string, code: string) {
  return proof('code', id, code);
}

@Injectable()
export class EmailCodesService {
  constructor(
    private readonly db: PrismaService,
    private readonly mail: MailService,
    private readonly metrics: AuthMetrics,
  ) {}

  async issue(request: CodeRequest) {
    if (request.email.endsWith(LEGACY_ACCOUNT_DOMAIN)) throw new BadRequestException('Подтвердите личную почту');
    const challengeId = secretToken();
    const id = digest(challengeId);
    const code = this.generate();
    const saved = await this.db.$transaction(async tx => {
      const rate = await throttle(tx, request, true);
      const now = rate.createdAt;
      await tx.emailCodeEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - WINDOW) } } });
      await tx.emailChallenge.deleteMany({ where: { expiresAt: { lt: now } } });
      await tx.emailCodeEvent.create({ data: { ...rate, failed: false } });
      return tx.emailChallenge.create({ data: {
        ...request, id, client: digest(request.client), sentAt: now, expiresAt: new Date(now.getTime() + VALID_FOR),
        codeHash: codeMac(id, code),
      } });
    });
    return this.deliver(saved, code, challengeId);
  }

  private generate() {
    return randomInt(1_000_000).toString().padStart(6, '0');
  }

  private async deliver(row: EmailChallenge, code: string, challengeId: string, repeat = false) {
    const letter = codeLetter(row.purpose as CodePurpose, code, row.sentAt);
    const stop = this.metrics.delivery.startTimer({ purpose: row.purpose, send: repeat ? 'resend' : 'first' });
    const ok = await this.mail.sendTo(row.email, letter.subject, letter.text, letter.html).catch(() => false);
    stop({ result: ok ? 'sent' : 'failed' });
    if (!ok) {
      await this.db.emailChallenge.deleteMany({ where: { id: row.id, codeHash: row.codeHash } });
      throw new ServiceUnavailableException('Не удалось отправить код. Попробуйте позже');
    }
    return {
      challengeId, maskedEmail: maskAddress(row.email), expiresAt: row.expiresAt.toISOString(),
      resendAt: new Date(row.sentAt.getTime() + MINUTE).toISOString(),
    };
  }

  private async load(tx: Prisma.TransactionClient, challengeId: string, client: string, purpose: CodePurpose) {
    const id = digest(challengeId);
    await tx.$executeRaw`SELECT 1 FROM "EmailChallenge" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.emailChallenge.findUnique({ where: { id } });
    if (!row || row.purpose !== purpose || row.client !== digest(client) || row.expiresAt.getTime() <= Date.now()) {
      invalidCode();
    }
    return row;
  }

  async resend(challengeId: string, client: string, purpose: CodePurpose) {
    const { saved, code } = await this.db.$transaction(async tx => {
      const row = await this.load(tx, challengeId, client, purpose);
      const next = row.sentAt.getTime() + MINUTE;
      if (Date.now() < next) waitUntil(next);
      const rate = await throttle(tx, row, true);
      let code = this.generate();
      while (codeMac(row.id, code) === row.codeHash) code = this.generate();
      await tx.emailCodeEvent.create({ data: { ...rate, failed: false } });
      const saved = await tx.emailChallenge.update({ where: { id: row.id }, data: {
        codeHash: codeMac(row.id, code), sentAt: rate.createdAt, expiresAt: new Date(rate.createdAt.getTime() + VALID_FOR),
      } });
      return { saved, code };
    });
    return this.deliver(saved, code, challengeId, true);
  }

  async consume(challengeId: string, code: string, client: string, purpose: CodePurpose) {
    return this.consumeWith(challengeId, code, client, purpose, async (_tx, row) => row);
  }

  async consumeWith<T>(
    challengeId: string, code: string, client: string, purpose: CodePurpose,
    complete: (tx: Prisma.TransactionClient, row: EmailChallenge) => Promise<T>,
  ) {
    const result = await this.db.$transaction(async tx => {
      if (purpose === 'login') {
        const claim = await tx.emailChallenge.findUnique({
          where: { id: digest(challengeId), purpose, client: digest(client) }, select: { subject: true },
        });
        if (!claim) invalidCode();
        await lockSessionOwner(tx, claim.subject);
      }
      const row = await this.load(tx, challengeId, client, purpose);
      const rate = await throttle(tx, row, false);
      if (!timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(codeMac(row.id, code)))) {
        await tx.emailCodeEvent.create({ data: { ...rate, failed: true } });
        if (row.attempts >= 4) await tx.emailChallenge.delete({ where: { id: row.id } });
        else await tx.emailChallenge.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
        return null;
      }
      await tx.emailChallenge.delete({ where: { id: row.id } });
      return { value: await complete(tx, row) };
    });
    // Отказ после фиксации транзакции, иначе откат отменит подсчёт ошибок.
    this.metrics.checks.inc({ purpose, result: result ? 'accepted' : 'wrong' });
    if (!result) invalidCode();
    return result.value;
  }
}
