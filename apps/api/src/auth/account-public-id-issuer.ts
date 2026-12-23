import { ServiceUnavailableException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Counter, Registry } from 'prom-client';
import { isUniqueConflict } from '../prisma/unique-conflict';
import { generateAccountPublicId } from './account-public-id';

// При заполнении диапазона на 10% вероятность десяти совпадений подряд равна 10⁻¹⁰.
const MAX_ATTEMPTS = 10;

function counter(registry: Registry, name: string, help: string): Counter {
  const existing = registry.getSingleMetric(name);
  return existing ? existing as Counter : new Counter({ name, help, registers: [registry] });
}

export class AccountPublicIdIssuer {
  private readonly collisions: Counter;
  private readonly errors: Counter;

  constructor(private readonly prisma: PrismaClient, registry = new Registry()) {
    this.collisions = counter(registry, 'account_public_id_collisions_total', 'Попытки выдать занятый номер.');
    this.errors = counter(registry, 'account_public_id_errors_total', 'Неудачные операции выдачи номера.');
  }

  async collisionCount(): Promise<number> {
    return (await this.collisions.get()).values[0].value;
  }

  async ensure(accountId: string, country: string, preparedSerial?: number): Promise<string> {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId }, select: { createdAt: true, publicId: true, idBackfill: { select: { serial: true } } },
    });
    if (account.publicId !== null) return account.publicId;

    const assigned = await this.issueIfMissing(accountId, country, account.createdAt, preparedSerial ?? account.idBackfill?.serial);
    if (assigned) return assigned;

    // Номер уже записал параллельный запрос.
    const winner = await this.prisma.account.findFirstOrThrow({
      where: { id: accountId, publicId: { not: null } }, select: { publicId: true },
    });
    return winner.publicId;
  }

  // Перенос считает только собственные записи, даже если одну партию взяли два процесса.
  issueIfMissing(accountId: string, country: string, createdAt: Date, preparedSerial?: number): Promise<string | null> {
    return this.issue(country, createdAt, async publicId => {
      const result = await this.prisma.account.updateMany({
        where: { id: accountId, publicId: null }, data: { publicId },
      });
      return result.count === 1 ? publicId : null;
    }, preparedSerial);
  }

  // Запись и резерв в триггере атомарны. Каждая попытка начинает новую транзакцию.
  async issue<T>(country: string, createdAt: Date, write: (publicId: string) => Promise<T>, preparedSerial?: number): Promise<T> {
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const serial = attempt === 0 ? preparedSerial : undefined;
        const publicId = generateAccountPublicId(country, createdAt, serial);
        try {
          return await write(publicId);
        } catch (error) {
          if (!isUniqueConflict(error, 'publicId')) throw error;
          this.collisions.inc();
        }
      }
      throw new ServiceUnavailableException('Не удалось выдать публичный ID. Попробуйте позже.');
    } catch (error) {
      this.errors.inc();
      throw error;
    }
  }
}
