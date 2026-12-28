BEGIN;
SET LOCAL lock_timeout = '2s';

-- Существующие назначения не дают права расходовать пакет организации.
ALTER TABLE "ExecutorEvent" ADD COLUMN "canUseAssistant" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "StudioExecutorChat" (
  "id" TEXT NOT NULL,
  "executorId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "name" TEXT,
  "messages" JSONB NOT NULL DEFAULT '[]',
  "version" INTEGER NOT NULL DEFAULT 0,
  "topic" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StudioExecutorChat_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StudioExecutorChat_executorId_fkey" FOREIGN KEY ("executorId")
    REFERENCES "StudioExecutor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StudioExecutorChat_eventId_fkey" FOREIGN KEY ("eventId")
    REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudioExecutorChat_executorId_eventId_updatedAt_id_idx"
  ON "StudioExecutorChat"("executorId", "eventId", "updatedAt", "id");
CREATE INDEX "StudioExecutorChat_eventId_idx" ON "StudioExecutorChat"("eventId");

COMMIT;
