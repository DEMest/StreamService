BEGIN;

CREATE TABLE "BoutScoreAction" (
    "id" TEXT NOT NULL,
    "boutId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "undoesActionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoutScoreAction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BoutScoreAction_boutId_fkey" FOREIGN KEY ("boutId") REFERENCES "Bout"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BoutScoreAction_undoesActionId_fkey" FOREIGN KEY ("undoesActionId") REFERENCES "BoutScoreAction"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "BoutScoreAction_undoesActionId_key" ON "BoutScoreAction"("undoesActionId");
CREATE UNIQUE INDEX "BoutScoreAction_boutId_revision_key" ON "BoutScoreAction"("boutId", "revision");

COMMIT;
