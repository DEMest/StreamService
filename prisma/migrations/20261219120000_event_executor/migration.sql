BEGIN;

ALTER TABLE "Event"
  ADD COLUMN "executorAccountId" TEXT,
  ADD COLUMN "executorNickname" TEXT,
  ADD COLUMN "executorTokenHash" TEXT,
  ADD COLUMN "executorExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Event_executorTokenHash_key" ON "Event"("executorTokenHash");
CREATE INDEX "Event_executorAccountId_id_idx" ON "Event"("executorAccountId", "id");
ALTER TABLE "Event" ADD CONSTRAINT "Event_executorAccountId_fkey"
  FOREIGN KEY ("executorAccountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
