-- Без переписывания таблиц и переноса данных. Если заняты Event/Athlete,
-- откатываем всю миграцию вместо ожидания блокировки под нагрузкой.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE "CatalogCity" (
  "countryCode" TEXT NOT NULL,
  "city" TEXT NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL CHECK ("lat" BETWEEN -90 AND 90),
  "lng" DOUBLE PRECISION NOT NULL CHECK ("lng" BETWEEN -180 AND 180),
  CONSTRAINT "CatalogCity_pkey" PRIMARY KEY ("countryCode", "city")
);

ALTER TABLE "Event" ADD COLUMN "discipline" TEXT, ADD COLUMN "ageGroup" TEXT;
ALTER TABLE "Athlete" ADD COLUMN "countryCode" TEXT;

CREATE TABLE "EventCatalogLink" (
  "eventId" TEXT PRIMARY KEY REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "source" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "EventCatalogLink_source_externalId_key" ON "EventCatalogLink"("source", "externalId");

CREATE TABLE "AthleteCatalogLink" (
  "athleteId" TEXT PRIMARY KEY REFERENCES "Athlete"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "source" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AthleteCatalogLink_source_externalId_key" ON "AthleteCatalogLink"("source", "externalId");

COMMIT;
