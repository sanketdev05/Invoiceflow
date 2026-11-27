BEGIN;

CREATE TYPE "InvoiceEmailDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'ACCEPTED', 'FAILED', 'UNCERTAIN');

CREATE UNIQUE INDEX "Invoice_workspaceId_id_key" ON "Invoice"("workspaceId", "id");

CREATE TABLE "InvoiceEmailDeliveryAttempt" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "activeInvoiceId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "status" "InvoiceEmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "requestHash" TEXT,
  "providerMessageId" TEXT,
  "providerAttemptedAt" TIMESTAMP(3),
  "acceptedAt" TIMESTAMP(3),
  "reconciledAt" TIMESTAMP(3),
  "leaseExpiresAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "InvoiceEmailDeliveryAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InvoiceEmailDeliveryAttempt_workspaceId_invoiceId_fkey"
    FOREIGN KEY ("workspaceId", "invoiceId")
    REFERENCES "Invoice"("workspaceId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InvoiceEmailDeliveryAttempt_workspaceId_idempotencyKey_key"
  ON "InvoiceEmailDeliveryAttempt"("workspaceId", "idempotencyKey");
CREATE UNIQUE INDEX "InvoiceEmailDeliveryAttempt_providerMessageId_key"
  ON "InvoiceEmailDeliveryAttempt"("providerMessageId");
CREATE UNIQUE INDEX "InvoiceEmailDeliveryAttempt_activeInvoiceId_key"
  ON "InvoiceEmailDeliveryAttempt"("activeInvoiceId");
CREATE INDEX "InvoiceEmailDeliveryAttempt_workspaceId_invoiceId_status_idx"
  ON "InvoiceEmailDeliveryAttempt"("workspaceId", "invoiceId", "status");

COMMIT;
