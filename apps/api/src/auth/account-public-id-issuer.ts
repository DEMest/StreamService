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

  constructor(private readonly prisma: PrismaClient, registry: Registry) {
    this.collisions = counter(registry, 'account_public_id_collisions_total', 'Попытки выдать занятый номер.');
    this.errors = counter(registry, 'account_public_id_errors_total', 'Неудачные операции выдачи номера.');
  }

  async ensure(accountId: string, country: string, preparedSerial?: number): Promise<string> {
    try {
      const account = await this.prisma.account.findUniqueOrThrow({
        where: { id: accountId }, select: { createdAt: true, publicId: true },
      });
      if (account.publicId !== null) return account.publicId;

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const serial = attempt === 0 ? preparedSerial : undefined;
        const publicId = generateAccountPublicId(country, account.createdAt, serial);
        // Каждый UPDATE и резерв в триггере атомарны. После конфликта повторяем в новой транзакции.
        try {
          const result = await this.prisma.account.updateMany({
            where: { id: accountId, publicId: null }, data: { publicId },
          });
          if (result.count === 1) return publicId;
        } catch (error) {
          if (!isUniqueConflict(error, 'publicId')) throw error;
          this.collisions.inc();
          continue;
        }

        // Номер уже записал параллельный запрос.
        const winner = await this.prisma.account.findFirstOrThrow({
          where: { id: accountId, publicId: { not: null } }, select: { publicId: true },
        });
        return winner.publicId;
      }
      throw new ServiceUnavailableException('Не удалось выдать публичный ID. Попробуйте позже.');
    } catch (error) {
      this.errors.inc();
      throw error;
    }
  }
}
