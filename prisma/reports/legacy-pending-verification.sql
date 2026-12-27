-- Legacy PENDING_VERIFICATION report and corrective statement.
--
-- Run the report first. If it returns no rows, the corrective statement is a
-- no-op and nothing else is needed. Both statements are safe to run twice.

-- 1. Report: transactions still carrying the retired status.
SELECT status,
       count(*)          AS rows,
       min("createdAt")  AS oldest,
       max("createdAt")  AS newest
FROM "Transaction"
WHERE status = 'PENDING_VERIFICATION'
GROUP BY status;

-- 2. Report: the same value anywhere else it could have been written.
SELECT 'IncomingPaymentEvent' AS table_name, count(*) AS rows
FROM "IncomingPaymentEvent"
WHERE result = 'PENDING_VERIFICATION'
UNION ALL
SELECT 'MismatchedPayment', count(*)
FROM "MismatchedPayment"
WHERE status = 'PENDING_VERIFICATION';

-- 3. Corrective statement, idempotent. Only needed when step 1 returns rows.
-- A checkout left in PENDING_VERIFICATION was never confirmed and its session
-- expired long ago, so EXPIRED is the truthful status; the note keeps the trail.
UPDATE "Transaction"
SET status = 'EXPIRED',
    note = CASE
             WHEN coalesce(note, '') = '' THEN '[legacy PENDING_VERIFICATION]'
             ELSE note || ' [legacy PENDING_VERIFICATION]'
           END
WHERE status = 'PENDING_VERIFICATION';

-- 4. Confirm the correction.
SELECT status, count(*) FROM "Transaction" WHERE status = 'PENDING_VERIFICATION' GROUP BY status;
