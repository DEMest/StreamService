ALTER TABLE "Event"
  ADD COLUMN "partnerText" TEXT,
  ADD COLUMN "partnerLink" TEXT,
  ADD COLUMN "partnerLogoPath" TEXT,
  ADD CONSTRAINT "Event_partner_complete" CHECK (
    num_nonnulls("partnerText", "partnerLink", "partnerLogoPath") IN (0, 3)
  );
