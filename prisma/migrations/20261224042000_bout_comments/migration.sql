CREATE TABLE "BoutComment" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "boutId" TEXT NOT NULL,
  "text" VARCHAR(500) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BoutComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoutComment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BoutComment_boutId_fkey" FOREIGN KEY ("boutId") REFERENCES "Bout"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "BoutComment_boutId_createdAt_id_idx" ON "BoutComment"("boutId", "createdAt", "id");
CREATE INDEX "BoutComment_accountId_idx" ON "BoutComment"("accountId");
