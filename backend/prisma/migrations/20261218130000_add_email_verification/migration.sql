DO $$ BEGIN
  CREATE TYPE "EmailVerificationPurpose" AS ENUM ('ACCOUNT', 'EMAIL_CHANGE', 'CLIENT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmail" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "EmailVerification" (
  "id" TEXT NOT NULL,
  "purpose" "EmailVerificationPurpose" NOT NULL,
  "email" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "verifiedAt" TIMESTAMP(3),
  "userId" TEXT,
  "clientId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EmailVerification_tokenHash_key"
ON "EmailVerification"("tokenHash");
CREATE INDEX IF NOT EXISTS "EmailVerification_userId_expiresAt_idx"
ON "EmailVerification"("userId", "expiresAt");
CREATE INDEX IF NOT EXISTS "EmailVerification_clientId_expiresAt_idx"
ON "EmailVerification"("clientId", "expiresAt");

DO $$ BEGIN
  ALTER TABLE "EmailVerification"
  ADD CONSTRAINT "EmailVerification_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "EmailVerification"
  ADD CONSTRAINT "EmailVerification_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
