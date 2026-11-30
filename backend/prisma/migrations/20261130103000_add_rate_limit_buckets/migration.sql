BEGIN;

CREATE TABLE "RateLimitBucket" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "windowStart" TIMESTAMP(3) NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RateLimitBucket_scope_clientKey_windowStart_key"
  ON "RateLimitBucket"("scope", "clientKey", "windowStart");
CREATE INDEX "RateLimitBucket_windowStart_idx"
  ON "RateLimitBucket"("windowStart");
CREATE INDEX "InvoiceEmailDeliveryAttempt_workspaceId_createdAt_idx"
  ON "InvoiceEmailDeliveryAttempt"("workspaceId", "createdAt");

COMMIT;
