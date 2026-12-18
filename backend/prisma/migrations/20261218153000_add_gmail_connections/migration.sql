DO $$ BEGIN
  CREATE TYPE "GmailConnectionStatus" AS ENUM ('CONNECTED', 'REVOKED', 'EXPIRED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "GmailConnection" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "googleAccountId" TEXT NOT NULL,
  "email" TEXT NOT NOT NULL,
  "encryptedAccessToken" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "scopes" TEXT NOT NULL,
  "status" "GmailConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
  "revokedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GmailConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GmailConnection_workspaceId_key"
ON "GmailConnection"("workspaceId");
CREATE INDEX IF NOT EXISTS "GmailConnection_ownerId_status_idx"
ON "GmailConnection"("ownerId", "status");
CREATE INDEX IF NOT EXISTS "GmailConnection_workspaceId_status_idx"
ON "GmailConnection"("workspaceId", "status");

DO $$ BEGIN
  ALTER TABLE "GmailConnection"
  ADD CONSTRAINT "GmailConnection_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "GmailConnection"
  ADD CONSTRAINT "GmailConnection_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "GmailOAuthState" (
  "id" TEXT NOT NULL,
  "stateHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GmailOAuthState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GmailOAuthState_stateHash_key"
ON "GmailOAuthState"("stateHash");
CREATE INDEX IF NOT EXISTS "GmailOAuthState_userId_workspaceId_expiresAt_idx"
ON "GmailOAuthState"("userId", "workspaceId", "expiresAt");

DO $$ BEGIN
  ALTER TABLE "GmailOAuthState"
  ADD CONSTRAINT "GmailOAuthState_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "GmailOAuthState"
  ADD CONSTRAINT "GmailOAuthState_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
