BEGIN;

ALTER TABLE "Organization" ADD COLUMN "secretaryUntil" TIMESTAMP(3);

ALTER TABLE "Event" ADD COLUMN "secretaryProfile" TEXT,
ADD COLUMN "secretaryStartedAt" TIMESTAMP(3);

ALTER TABLE "Venue" ADD COLUMN "assignmentVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "secretaryAccountId" TEXT;

ALTER TABLE "Bout" ADD COLUMN "blueWarnings" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "leader" TEXT,
ADD COLUMN "redWarnings" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "victoryMethod" TEXT;

ALTER TABLE "BoutScoreAction" ADD COLUMN "actorId" TEXT,
ADD COLUMN "commandHash" TEXT,
ADD COLUMN "commandId" TEXT,
ADD COLUMN "label" TEXT;

CREATE TABLE "SecretaryInvitation" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "venues" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "acceptedById" TEXT,
  "revokedAt" TIMESTAMP(3),

  CONSTRAINT "SecretaryInvitation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecretaryAudit" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "details" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SecretaryAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SecretaryInvitation_tokenHash_key" ON "SecretaryInvitation"("tokenHash");

CREATE INDEX "SecretaryInvitation_eventId_email_idx" ON "SecretaryInvitation"("eventId", "email");

CREATE INDEX "SecretaryAudit_eventId_createdAt_idx" ON "SecretaryAudit"("eventId", "createdAt");

CREATE INDEX "Venue_secretaryAccountId_idx" ON "Venue"("secretaryAccountId");

CREATE UNIQUE INDEX "BoutScoreAction_boutId_commandId_key" ON "BoutScoreAction"("boutId", "commandId");

ALTER TABLE "Venue" ADD CONSTRAINT "Venue_secretaryAccountId_fkey" FOREIGN KEY ("secretaryAccountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SecretaryInvitation" ADD CONSTRAINT "SecretaryInvitation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SecretaryAudit" ADD CONSTRAINT "SecretaryAudit_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Предупреждение и преимущество при равном счёте тоже меняют публичное табло.
DROP TRIGGER bout_scoreboard_revision ON "Bout";
CREATE TRIGGER bout_scoreboard_revision
BEFORE UPDATE OF "redScore", "blueScore", "startedAt", "endedAt", "redWarnings", "blueWarnings", "leader", "winner", "victoryMethod" ON "Bout"
FOR EACH ROW
WHEN ((OLD."redScore", OLD."blueScore", OLD."startedAt", OLD."endedAt", OLD."redWarnings", OLD."blueWarnings", OLD."leader", OLD."winner", OLD."victoryMethod")
  IS DISTINCT FROM (NEW."redScore", NEW."blueScore", NEW."startedAt", NEW."endedAt", NEW."redWarnings", NEW."blueWarnings", NEW."leader", NEW."winner", NEW."victoryMethod"))
EXECUTE FUNCTION increment_scoreboard_revision();

-- Старая вкладка не должна начать пару, в которой успели заменить участника.
-- Обе функции выставляют OLD + 1, даже если изменились одновременно состав и счёт.
CREATE FUNCTION increment_secretary_pair_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Event" WHERE id = NEW."eventId" AND "secretaryProfile" IS NOT NULL) THEN
    NEW."scoreboardRevision" := OLD."scoreboardRevision" + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER secretary_pair_revision
BEFORE UPDATE OF "redAthleteId", "blueAthleteId", "venueId" ON "Bout"
FOR EACH ROW
WHEN ((OLD."redAthleteId", OLD."blueAthleteId", OLD."venueId")
  IS DISTINCT FROM (NEW."redAthleteId", NEW."blueAthleteId", NEW."venueId"))
EXECUTE FUNCTION increment_secretary_pair_revision();

COMMIT;
