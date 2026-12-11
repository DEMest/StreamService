ALTER TABLE "Recording" ADD COLUMN "sourceTimeline" JSONB;

CREATE TABLE "BoutRecording" (
  "id" TEXT NOT NULL,
  "boutId" TEXT NOT NULL,
  "broadcastId" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  "quad" INTEGER,
  "nextAttemptAt" TIMESTAMP(3),
  "manifestPath" TEXT,
  CONSTRAINT "BoutRecording_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoutRecording_boutId_fkey" FOREIGN KEY ("boutId") REFERENCES "Bout"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoutRecording_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "Broadcast"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "BoutRecording_boutId_startedAt_key" ON "BoutRecording"("boutId", "startedAt");
CREATE INDEX "BoutRecording_broadcastId_idx" ON "BoutRecording"("broadcastId");
CREATE INDEX "BoutRecording_nextAttemptAt_idx" ON "BoutRecording"("nextAttemptAt");
