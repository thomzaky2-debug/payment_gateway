-- Additive only: new nullable/defaulted columns and one index.
-- Safe to run on a live database; no existing row is rewritten.

ALTER TABLE "WebhookLog" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
ALTER TABLE "WebhookLog" ADD COLUMN IF NOT EXISTS "statusChangedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "WebhookLog_clientId_sessionId_statusChangedAt_idx"
  ON "WebhookLog"("clientId", "sessionId", "statusChangedAt");

ALTER TABLE "DetectorDevice" ADD COLUMN IF NOT EXISTS "unreadNotifications" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DetectorDevice" ADD COLUMN IF NOT EXISTS "droppedNotifications" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DetectorDevice" ADD COLUMN IF NOT EXISTS "lastUnreadAt" TIMESTAMP(3);
