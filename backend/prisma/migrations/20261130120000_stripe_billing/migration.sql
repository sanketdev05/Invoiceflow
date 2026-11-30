CREATE UNIQUE INDEX "Subscription_providerCheckoutId_key"
ON "Subscription"("providerCheckoutId");

ALTER TABLE "Subscription"
ALTER COLUMN "provider" SET DEFAULT 'STRIPE';

UPDATE "Subscription" AS s
SET
  "planId" = (SELECT id FROM "Plan" WHERE key = 'FREE'),
  "status" = 'CANCELED',
  "providerSubscriptionId" = NULL,
  "providerCheckoutId" = NULL,
  "currentPeriodStart" = NULL,
  "currentPeriodEnd" = NULL,
  "cancelAtPeriodEnd" = false,
  "gracePeriodEndsAt" = NULL,
  "canceledAt" = COALESCE(s."canceledAt", CURRENT_TIMESTAMP)
WHERE s."provider" = 'MOCK'
  AND s."planId" IN (
    SELECT id FROM "Plan" WHERE key IN ('PRO', 'BUSINESS')
  );

ALTER TABLE "Subscription"
ADD COLUMN "lastProviderEventAt" TIMESTAMP(3);

ALTER TABLE "Subscription"
ADD COLUMN "checkoutAttemptId" TEXT;
