ALTER TABLE "Client" ADD COLUMN "vodafoneCashNumber" TEXT, ADD COLUMN "vodafoneCashDeviceId" TEXT;
CREATE UNIQUE INDEX "Client_vodafoneCashNumber_key" ON "Client"("vodafoneCashNumber");
ALTER TABLE "Transaction"
  ADD COLUMN "paymentMethod" TEXT NOT NULL DEFAULT 'INSTAPAY',
  ADD COLUMN "paymentMethodSelectedAt" TIMESTAMP(3),
  ADD COLUMN "allowPaymentChoice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "IncomingPaymentEvent" ADD COLUMN "paymentMethod" TEXT NOT NULL DEFAULT 'INSTAPAY';
ALTER TABLE "MismatchedPayment" ADD COLUMN "paymentMethod" TEXT NOT NULL DEFAULT 'INSTAPAY';
CREATE INDEX "Transaction_clientId_paymentMethod_recipientHandle_senderHa_idx"
  ON "Transaction"("clientId", "paymentMethod", "recipientHandle", "senderHandle", "amountCents", "status");
