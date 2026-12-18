ALTER TABLE "Invoice"
ADD COLUMN "creationKey" TEXT,
ADD COLUMN "creationHash" TEXT;

CREATE UNIQUE INDEX "Invoice_workspaceId_creationKey_key"
ON "Invoice"("workspaceId", "creationKey")
WHERE "creationKey" IS NOT NULL;
