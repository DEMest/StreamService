CREATE TABLE "AccountEventFavorites" (
  "accountId" TEXT PRIMARY KEY REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  CONSTRAINT "AccountEventFavorites_limit" CHECK (cardinality("eventIds") <= 200)
);
