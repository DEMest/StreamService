import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { publicSiteUrl } from '../seo/site-url';
import { publicEventWhereSql } from './event-visibility';

interface ClaimedEmail {
  accountId: string;
  eventId: string;
  email: string;
  title: string;
}

@Injectable()
export class TournamentStartEmailService {
  private readonly logger = new Logger(TournamentStartEmailService.name);

  constructor(private readonly prisma: PrismaService, private readonly mail: MailService) {}

  @Cron('*/10 * * * * *', { waitForCompletion: true })
  async deliver(): Promise<void> {
    if (!this.mail.canSendToRecipient()) return;

    // Фиксируем попытку до обращения к SMTP. Если процесс остановится после
    // приёма письма сервером или ответ потеряется, второй попытки не будет.
    const claimed = await this.prisma.$queryRaw<ClaimedEmail[]>`
      WITH pending AS (
        SELECT n."accountId", n."eventId", a.email, e.title
        FROM "TournamentStartEmail" n
        JOIN "TournamentStarted" t ON t."eventId" = n."eventId"
        JOIN "Account" a ON a.id = n."accountId"
        JOIN "Event" e ON e.id = n."eventId"
        JOIN "Organization" o ON o.id = e."orgId"
        WHERE n."claimedAt" IS NULL AND a."emailVerifiedAt" IS NOT NULL
          AND ${publicEventWhereSql}
        ORDER BY t."startedAt", n."eventId", n."accountId"
        LIMIT 10
        FOR UPDATE OF n SKIP LOCKED
      )
      UPDATE "TournamentStartEmail" n SET "claimedAt" = CURRENT_TIMESTAMP
      FROM pending p
      WHERE n."eventId" = p."eventId" AND n."accountId" = p."accountId"
      RETURNING p."accountId", p."eventId", p.email, p.title
    `;
    await Promise.all(claimed.map((email) => this.send(email)));
  }

  private async send({ accountId, eventId, email, title }: ClaimedEmail): Promise<void> {
    try {
      const site = publicSiteUrl();
      const link = site ? `\n\nСмотреть: ${site}/events/${encodeURIComponent(eventId)}` : '';
      const sent = await this.mail.sendTo(email, 'Турнир начался', `Турнир «${title}» начался.${link}`);
      if (sent) {
        await this.prisma.tournamentStartEmail.updateMany({ where: { accountId, eventId }, data: { sentAt: new Date() } });
      }
    } catch (error) {
      this.logger.error(`Не удалось обработать доставку о начале турнира ${eventId}`, (error as Error).stack);
    }
  }
}
