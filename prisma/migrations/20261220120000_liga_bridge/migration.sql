ALTER TABLE "Venue"
  ADD COLUMN "scoreSource" TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "arenaMatId" TEXT,
  ADD COLUMN "overlayDelayMs" INTEGER NOT NULL DEFAULT 8000,
  ADD COLUMN "overlayEnabled" BOOLEAN NOT NULL DEFAULT true;
CREATE UNIQUE INDEX "Venue_eventId_arenaMatId_key" ON "Venue" ("eventId", "arenaMatId");

ALTER TABLE "Bout"
  ADD COLUMN "arenaNumber" INTEGER,
  ADD COLUMN "arenaStage" TEXT,
  ADD COLUMN "arenaDiscipline" TEXT,
  ADD COLUMN "arenaAgeGroup" TEXT,
  ADD COLUMN "arenaRosterConflict" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "arenaConfirmedAt" TIMESTAMP(3);
CREATE INDEX "BoutScoreAction_createdAt_idx" ON "BoutScoreAction" ("createdAt");

CREATE TABLE "BridgeConnection" (
  "eventId" TEXT PRIMARY KEY REFERENCES "Event"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "codeHash" TEXT UNIQUE,
  "codeExpiresAt" TIMESTAMP(3),
  "tokenHash" TEXT UNIQUE,
  "issuedBy" TEXT,
  "arenaEventId" TEXT,
  "importVersion" INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE "TimingPoint" (
  id TEXT PRIMARY KEY,
  "venueId" TEXT NOT NULL REFERENCES "Venue"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "boutId" TEXT REFERENCES "Bout"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "at" TIMESTAMP(3) NOT NULL,
  state JSONB NOT NULL
);
CREATE INDEX "TimingPoint_venueId_at_idx" ON "TimingPoint" ("venueId", "at");
CREATE INDEX "TimingPoint_boutId_at_idx" ON "TimingPoint" ("boutId", "at");
