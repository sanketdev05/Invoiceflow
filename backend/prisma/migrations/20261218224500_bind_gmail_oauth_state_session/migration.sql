ALTER TABLE "GmailOAuthState"
ADD COLUMN "sessionId" TEXT;

UPDATE "GmailOAuthState"
SET "sessionId" = ''
WHERE "sessionId" IS NULL;

ALTER TABLE "GmailOAuthState"
ALTER COLUMN "sessionId" SET NOT NULL;
