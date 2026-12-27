-- Merchant search filters with ILIKE '%term%', which no btree index can serve.
-- A trigram GIN index turns it into a bitmap index scan.
--
-- The whole thing sits inside one block with an exception handler: if the host
-- will not allow the extension (managed Postgres without contrib, or a role
-- without CREATE EXTENSION), the block rolls back — extension and index both —
-- and leaves a notice. Search keeps working through the ILIKE, only slower.
-- Nothing is left half-applied.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "Transaction_search_trgm_idx" ON "Transaction" USING gin (
    "senderHandle" gin_trgm_ops,
    "recipientHandle" gin_trgm_ops,
    "sessionId" gin_trgm_ops,
    "detectedRef" gin_trgm_ops
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm unavailable (%), skipping the trigram search index', SQLERRM;
END $$;
