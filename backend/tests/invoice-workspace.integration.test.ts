import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { Pool } from "pg";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must point to the dedicated invoiceflow_constraint_test database.");
}

const testDatabase = new URL(testDatabaseUrl);
const databaseName = decodeURIComponent(testDatabase.pathname.slice(1));
const hostname = testDatabase.hostname.replace(/^\[|\]$/g, "");

if (databaseName !== "invoiceflow_constraint_test") {
  throw new Error("Integration tests are restricted to the invoiceflow_constraint_test database.");
}

if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) {
  throw new Error("Integration tests are restricted to a local PostgreSQL server.");
}

const pool = new Pool({ connectionString: testDatabaseUrl });

after(async () => {
  await pool.end();
});

test("PostgreSQL rejects invoices whose client belongs to another workspace", async () => {
  const connection = await pool.connect();
  const firstOwnerId = randomUUID();
  const secondOwnerId = randomUUID();
  const firstWorkspaceId = randomUUID();
  const secondWorkspaceId = randomUUID();
  const firstClientId = randomUUID();
  const secondClientId = randomUUID();
  const suffix = randomUUID();

  try {
    await connection.query("BEGIN");

    for (const [id, email] of [
      [firstOwnerId, `first-${suffix}@example.test`],
      [secondOwnerId, `second-${suffix}@example.test`]
    ]) {
      await connection.query(
        'INSERT INTO "User" ("id", "email", "name", "passwordHash", "updatedAt") VALUES ($1, $2, $3, $4, NOW())',
        [id, email, "Integration Test", "unused"]
      );
    }

    await connection.query(
      'INSERT INTO "Workspace" ("id", "name", "ownerId", "updatedAt") VALUES ($1, $2, $3, NOW()), ($4, $5, $6, NOW())',
      [firstWorkspaceId, "First test workspace", firstOwnerId, secondWorkspaceId, "Second test workspace", secondOwnerId]
    );

    await connection.query(
      'INSERT INTO "Client" ("id", "workspaceId", "name", "email", "updatedAt") VALUES ($1, $2, $3, $4, NOW()), ($5, $6, $7, $8, NOW())',
      [
        firstClientId,
        firstWorkspaceId,
        "First test client",
        `client-one-${suffix}@example.test`,
        secondClientId,
        secondWorkspaceId,
        "Second test client",
        `client-two-${suffix}@example.test`
      ]
    );

    const insertInvoice = `
      INSERT INTO "Invoice" ("id", "workspaceId", "clientId", "number", "amountCents", "updatedAt")
      VALUES ($1, $2, $3, $4, 1000, NOW())
    `;

    await connection.query(insertInvoice, [
      randomUUID(),
      firstWorkspaceId,
      firstClientId,
      `SAME-${suffix}`
    ]);

    await connection.query("SAVEPOINT cross_workspace_invoice");
    await assert.rejects(
      connection.query(insertInvoice, [
        randomUUID(),
        firstWorkspaceId,
        secondClientId,
        `CROSS-${suffix}`
      ]),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "23503"
    );
    await connection.query("ROLLBACK TO SAVEPOINT cross_workspace_invoice");
  } finally {
    await connection.query("ROLLBACK");
    connection.release();
  }
});
