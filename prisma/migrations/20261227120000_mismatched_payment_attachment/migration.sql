-- Additive: records which checkout a mismatched payment was attached to by hand.
ALTER TABLE "MismatchedPayment" ADD COLUMN "resolvedSessionId" TEXT;
ALTER TABLE "MismatchedPayment" ADD COLUMN "resolvedAt" TIMESTAMP(3);
