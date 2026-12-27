-- Matching works in integer piasters; every candidate query filters on
-- "amountCents". The parallel amountEgp index was written on every insert and
-- never read (idx_scan = 0, 4.9 MB), so it is dead weight.
DROP INDEX IF EXISTS "Transaction_clientId_senderHandle_amountEgp_status_idx";
