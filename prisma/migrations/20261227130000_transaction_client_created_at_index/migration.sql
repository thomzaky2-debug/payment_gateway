-- The merchant list, export and mobile feed all read one tenant ordered by
-- createdAt. Without this, Postgres walks the global createdAt index and
-- filters by clientId, which degrades as other tenants add rows.
CREATE INDEX IF NOT EXISTS "Transaction_clientId_createdAt_idx" ON "Transaction"("clientId", "createdAt");
