BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE "Organization" ADD COLUMN "studioAssistantEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Старый API всегда заполнял обе даты. На длительную проверку таблицы не берём блокировку.
ALTER TABLE "Event"
  ALTER COLUMN "startsOn" DROP NOT NULL,
  ALTER COLUMN "endsOn" DROP NOT NULL,
  ADD COLUMN "plannedStartTime" TEXT,
  ADD COLUMN "plannedEndTime" TEXT,
  ADD CONSTRAINT "Event_poster_dates" CHECK ("endsOn" IS NULL OR "startsOn" IS NOT NULL) NOT VALID;

CREATE TABLE "StudioDraftChat" (
  "eventId" TEXT PRIMARY KEY REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "messages" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1
);

COMMIT;
