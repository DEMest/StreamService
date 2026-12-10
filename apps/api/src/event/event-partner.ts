import type { Prisma } from '@prisma/client';
import type { EventPartnerDto } from './event-partner.dto';

export const eventPartnerSelect = {
  partnerText: true,
  partnerLink: true,
  partnerLogoPath: true,
} satisfies Prisma.EventSelect;

type EventPartner = Prisma.EventGetPayload<{ select: typeof eventPartnerSelect }>;

export function toEventPartner(event: EventPartner, eventUrl: string): EventPartnerDto | null {
  const { partnerText, partnerLink, partnerLogoPath } = event;
  return partnerText && partnerLink && partnerLogoPath
    ? { text: partnerText, link: partnerLink, logoUrl: `${eventUrl}/partner/logo` }
    : null;
}
