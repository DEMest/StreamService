BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE "StaffSession" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StaffSession_expiresAt_idx" ON "StaffSession"("expiresAt");

CREATE TABLE "PanelTicket" (
  "tokenHash" TEXT PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "StaffSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PanelTicket_expiresAt_idx" ON "PanelTicket"("expiresAt");

COMMIT;
