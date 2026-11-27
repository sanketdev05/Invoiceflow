BEGIN;

DROP INDEX "Workspace_ownerId_key";

CREATE INDEX "Workspace_ownerId_idx" ON "Workspace"("ownerId");

COMMIT;
