BEGIN;

CREATE TABLE "BoutLike" (
  "accountId" TEXT NOT NULL REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "boutId" TEXT NOT NULL REFERENCES "Bout"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoutLike_pkey" PRIMARY KEY ("accountId", "boutId")
);

CREATE INDEX "BoutLike_boutId_idx" ON "BoutLike"("boutId");

CREATE TABLE "TournamentSubscription" (
  "accountId" TEXT NOT NULL REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TournamentSubscription_pkey" PRIMARY KEY ("accountId", "eventId")
);

CREATE INDEX "TournamentSubscription_eventId_idx" ON "TournamentSubscription"("eventId");

CREATE TABLE "TournamentStarted" (
  "eventId" TEXT NOT NULL REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "startedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TournamentStarted_pkey" PRIMARY KEY ("eventId")
);

CREATE TABLE "TournamentStartEmail" (
  "accountId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL REFERENCES "TournamentStarted"("eventId") ON DELETE CASCADE ON UPDATE CASCADE,
  "claimedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  CONSTRAINT "TournamentStartEmail_pkey" PRIMARY KEY ("accountId", "eventId"),
  CONSTRAINT "TournamentStartEmail_accountId_eventId_fkey" FOREIGN KEY ("accountId", "eventId")
    REFERENCES "TournamentSubscription"("accountId", "eventId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TournamentStartEmail_eventId_idx" ON "TournamentStartEmail"("eventId");
CREATE INDEX "TournamentStartEmail_pending_idx" ON "TournamentStartEmail"("eventId", "accountId")
  WHERE "claimedAt" IS NULL;

CREATE FUNCTION register_tournament_started() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  WITH started AS (
    INSERT INTO "TournamentStarted" ("eventId", "startedAt") VALUES (NEW.id, NEW."startedAt")
    ON CONFLICT ("eventId") DO NOTHING
    RETURNING "eventId"
  )
  INSERT INTO "TournamentStartEmail" ("eventId", "accountId")
  SELECT s."eventId", s."accountId"
  FROM started t
  JOIN "TournamentSubscription" s ON s."eventId" = t."eventId"
  JOIN "Account" a ON a.id = s."accountId"
  WHERE a."emailVerifiedAt" IS NOT NULL
  FOR KEY SHARE OF s;

  RETURN NULL;
END;
$$;

CREATE TRIGGER tournament_started
AFTER UPDATE OF "startedAt" ON "Event"
FOR EACH ROW
WHEN (OLD."startedAt" IS NULL AND NEW."startedAt" IS NOT NULL AND NEW."publishedAt" IS NOT NULL)
EXECUTE FUNCTION register_tournament_started();

COMMIT;
