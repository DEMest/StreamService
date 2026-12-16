BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE "StudioAssistantSession" (
  "id" TEXT PRIMARY KEY,
  "orgId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT,
  "messages" JSONB NOT NULL DEFAULT '[]',
  "version" INTEGER NOT NULL DEFAULT 0,
  "eventId" TEXT,
  "streamId" TEXT,
  "topic" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CHECK ("eventId" IS NULL OR "streamId" IS NULL)
);

CREATE INDEX "StudioAssistantSession_orgId_updatedAt_id_idx"
  ON "StudioAssistantSession" ("orgId", "updatedAt", "id");

COMMIT;
