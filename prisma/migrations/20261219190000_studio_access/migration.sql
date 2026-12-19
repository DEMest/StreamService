BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE "StudioExecutor" (
  "id" TEXT PRIMARY KEY,
  "orgId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "accountId" TEXT REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "nickname" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "tokenHash" TEXT,
  "expiresAt" TIMESTAMP(3),
  CONSTRAINT "StudioExecutor_identity" CHECK (
    ("accountId" IS NULL AND "tokenHash" IS NOT NULL AND "expiresAt" IS NOT NULL)
    OR ("accountId" IS NOT NULL AND "tokenHash" IS NULL AND "expiresAt" IS NULL)
  )
);
CREATE UNIQUE INDEX "StudioExecutor_tokenHash_key" ON "StudioExecutor"("tokenHash");
CREATE UNIQUE INDEX "StudioExecutor_orgId_accountId_key" ON "StudioExecutor"("orgId", "accountId");
CREATE INDEX "StudioExecutor_accountId_idx" ON "StudioExecutor"("accountId");

CREATE TABLE "ExecutorEvent" (
  "executorId" TEXT NOT NULL REFERENCES "StudioExecutor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "canAssignSecretaries" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("executorId", "eventId")
);
CREATE INDEX "ExecutorEvent_eventId_idx" ON "ExecutorEvent"("eventId");

CREATE TABLE "ExecutorStream" (
  "executorId" TEXT NOT NULL REFERENCES "StudioExecutor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "streamId" TEXT NOT NULL REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("executorId", "streamId")
);
CREATE INDEX "ExecutorStream_streamId_idx" ON "ExecutorStream"("streamId");

-- У принятого исполнителя объединяем все турниры организации. Ожидающие
-- приглашения сохраняют свои одноразовые ссылки. Права на ключи выдаются отдельно.
LOCK TABLE "Event" IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO "StudioExecutor" ("id", "orgId", "accountId", "nickname", "tokenHash", "expiresAt")
SELECT DISTINCT ON ("orgId", "executorAccountId", "executorTokenHash")
  'legacy_' || "id", "orgId", "executorAccountId", COALESCE("executorNickname", 'Исполнитель'),
  "executorTokenHash", "executorExpiresAt"
FROM "Event"
WHERE "executorAccountId" IS NOT NULL OR "executorTokenHash" IS NOT NULL
ORDER BY "orgId", "executorAccountId", "executorTokenHash", "id" DESC;

INSERT INTO "ExecutorEvent" ("executorId", "eventId", "canAssignSecretaries")
SELECT x.id, e.id, true
FROM "Event" e JOIN "StudioExecutor" x ON x."orgId" = e."orgId"
  AND (x."accountId" = e."executorAccountId" OR x."tokenHash" = e."executorTokenHash");

-- Во время смены версии API приглашение должно погашаться только в одном месте.
-- Если перенесены не все назначения, проверка откатит транзакцию целиком.
UPDATE "Event" e
SET "executorAccountId" = NULL, "executorNickname" = NULL,
    "executorTokenHash" = NULL, "executorExpiresAt" = NULL
WHERE EXISTS (SELECT 1 FROM "ExecutorEvent" g WHERE g."eventId" = e.id);
ALTER TABLE "Event" ADD CONSTRAINT "Event_legacy_executor_moved"
  CHECK ("executorAccountId" IS NULL AND "executorTokenHash" IS NULL);

COMMIT;
