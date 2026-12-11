BEGIN;

ALTER TABLE "Bout" ADD COLUMN "scoreboardRevision" INTEGER NOT NULL DEFAULT 0;

CREATE FUNCTION increment_scoreboard_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."scoreboardRevision" := OLD."scoreboardRevision" + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bout_scoreboard_revision
BEFORE UPDATE OF "redScore", "blueScore", "startedAt", "endedAt" ON "Bout"
FOR EACH ROW
WHEN ((OLD."redScore", OLD."blueScore", OLD."startedAt", OLD."endedAt")
  IS DISTINCT FROM (NEW."redScore", NEW."blueScore", NEW."startedAt", NEW."endedAt"))
EXECUTE FUNCTION increment_scoreboard_revision();

COMMIT;
