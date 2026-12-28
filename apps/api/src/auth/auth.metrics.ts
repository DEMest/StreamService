import { Counter, Gauge, Histogram, Registry } from 'prom-client';
import { PrismaService } from '../prisma/prisma.service';

// Метки берём только из закрытого списка действий и исходов. Адрес, ID и код не передаются.
export class AuthMetrics {
  readonly delivery: Histogram<'purpose' | 'send' | 'result'>;
  readonly checks: Counter<'purpose' | 'result'>;
  readonly recovered: Counter<'method'>;

  constructor(db: PrismaService, registry: Registry) {
    const registers = [registry];
    this.delivery = registry.getSingleMetric('auth_email_delivery_seconds') as typeof this.delivery ?? new Histogram({
      name: 'auth_email_delivery_seconds', help: 'Время до ответа SMTP при отправке кода.',
      labelNames: ['purpose', 'send', 'result'], registers,
    });
    this.checks = registry.getSingleMetric('auth_email_checks_total') as typeof this.checks ?? new Counter({
      name: 'auth_email_checks_total', help: 'Результаты проверки действующих кодов.',
      labelNames: ['purpose', 'result'], registers,
    });
    this.recovered = registry.getSingleMetric('auth_email_changes_total') as typeof this.recovered ?? new Counter({
      name: 'auth_email_changes_total', help: 'Успешные смены адреса по письму и резервному коду.',
      labelNames: ['method'], registers,
    });
    if (!registry.getSingleMetric('auth_organizations')) new Gauge({
      name: 'auth_organizations', help: 'Действующие организации по типу входа.',
      labelNames: ['entry'], registers,
      async collect() {
        const rows = await db.organization.groupBy({
          by: ['legacyLoginEnabled'], where: { isActive: true }, _count: true,
        }).catch(() => undefined);
        if (!rows) return;
        for (const shared of [true, false]) {
          this.set({ entry: shared ? 'shared' : 'personal' },
            rows.find(r => r.legacyLoginEnabled === shared)?._count ?? 0);
        }
      },
    });
  }
}
