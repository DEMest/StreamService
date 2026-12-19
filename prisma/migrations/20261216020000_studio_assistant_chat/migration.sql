BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE "StudioAssistantChat" (
  "orgId" TEXT PRIMARY KEY REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "messages" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "eventId" TEXT,
  "topic" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

-- Продолжаем диалог новейшего доступного черновика. Старые клиенты сохраняют свои беседы.
INSERT INTO "StudioAssistantChat" ("orgId", "eventId", "messages", "version", "updatedAt")
SELECT DISTINCT ON (e."orgId") e."orgId", e.id, c.messages, c.version, CURRENT_TIMESTAMP
FROM "StudioDraftChat" c
JOIN "Event" e ON e.id = c."eventId"
WHERE e."publishedAt" IS NULL AND e."startedAt" IS NULL AND e."endedAt" IS NULL
ORDER BY e."orgId", e."createdAt" DESC, e.id DESC;

COMMIT;
