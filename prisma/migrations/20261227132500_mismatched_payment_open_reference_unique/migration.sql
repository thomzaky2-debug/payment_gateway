-- A detector that retries the same receipt must not create a second open review
-- row: the merchant would see one payment twice and could attach it to two
-- checkouts. Resolved rows are excluded so a genuinely new payment that reuses
-- a reference can still be recorded.

-- Existing duplicates are marked DUPLICATE (kept, not deleted) so the index can
-- be created on a database that already holds them.
UPDATE "MismatchedPayment" m
SET status = 'DUPLICATE'
WHERE m."status" IN ('UNMATCHED', 'SENDER_MISMATCH')
  AND m."reference" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "MismatchedPayment" o
    WHERE o."clientId" = m."clientId"
      AND o."reference" = m."reference"
      AND o."status" IN ('UNMATCHED', 'SENDER_MISMATCH')
      AND (o."createdAt" < m."createdAt" OR (o."createdAt" = m."createdAt" AND o."id" < m."id"))
  );

CREATE UNIQUE INDEX IF NOT EXISTS "MismatchedPayment_clientId_reference_open_key"
  ON "MismatchedPayment" ("clientId", "reference")
  WHERE "reference" IS NOT NULL AND "status" IN ('UNMATCHED', 'SENDER_MISMATCH');
