ALTER TABLE "ChatMessage" ADD COLUMN "eventId" TEXT;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ChatMessage_eventId_createdAt_idx" ON "ChatMessage"("eventId", "createdAt");
