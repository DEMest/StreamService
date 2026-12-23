BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE TABLE "ExecutorAudit" (
  id BIGSERIAL PRIMARY KEY,
  "orgId" TEXT NOT NULL,
  "executorId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "recipientId" TEXT,
  kind TEXT NOT NULL,
  details JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ExecutorAudit_orgId_recipientId_id_idx" ON "ExecutorAudit"("orgId", "recipientId", id);

-- Старый обработчик принятия ищет токен в StudioExecutor. Убираем хеши оттуда
-- атомарно вместе с переносом, сохраняя исходные назначения и сроки.
LOCK TABLE "StudioExecutor" IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE "ExecutorInvitation" (
  id TEXT PRIMARY KEY,
  "executorId" TEXT NOT NULL REFERENCES "StudioExecutor"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL,
  "targetId" TEXT,
  email TEXT,
  "tokenHash" TEXT,
  "requestedById" TEXT,
  "issuedAtRevision" BIGINT NOT NULL,
  "eventCount" INTEGER NOT NULL,
  "streamCount" INTEGER NOT NULL,
  CONSTRAINT "ExecutorInvitation_recipient" CHECK (
    ("targetId" IS NOT NULL AND email IS NULL AND "tokenHash" IS NULL AND "requestedById" IS NULL)
    -- До доставки письма его нельзя принять даже из списка приглашений.
    OR ("targetId" IS NULL AND ("tokenHash" IS NOT NULL OR email IS NOT NULL) AND "requestedById" IS NULL)
    OR ("targetId" IS NULL AND email IS NULL AND "tokenHash" IS NULL AND "requestedById" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "ExecutorInvitation_executorId_key" ON "ExecutorInvitation"("executorId");
CREATE UNIQUE INDEX "ExecutorInvitation_tokenHash_key" ON "ExecutorInvitation"("tokenHash");
CREATE INDEX "ExecutorInvitation_targetId_idx" ON "ExecutorInvitation"("targetId");
CREATE INDEX "ExecutorInvitation_email_idx" ON "ExecutorInvitation"(email);
CREATE INDEX "ExecutorInvitation_requestedById_idx" ON "ExecutorInvitation"("requestedById");

INSERT INTO "ExecutorInvitation" (
  id, "executorId", "actorId", "tokenHash", "issuedAtRevision", "eventCount", "streamCount"
)
SELECT x.id, x.id, x."orgId", x."tokenHash", 0,
  (SELECT count(*) FROM "ExecutorEvent" WHERE "executorId" = x.id),
  (SELECT count(*) FROM "ExecutorStream" WHERE "executorId" = x.id)
FROM "StudioExecutor" x WHERE x."accountId" IS NULL;

ALTER TABLE "StudioExecutor" DROP CONSTRAINT "StudioExecutor_identity";
UPDATE "StudioExecutor" SET "tokenHash" = NULL WHERE "accountId" IS NULL;
ALTER TABLE "StudioExecutor" ADD CONSTRAINT "StudioExecutor_identity" CHECK (
  "tokenHash" IS NULL AND (("accountId" IS NULL) = ("expiresAt" IS NOT NULL))
);
COMMIT;
