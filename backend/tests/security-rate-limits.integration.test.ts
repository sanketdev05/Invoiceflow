import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { once } from "node:events";
import { after, test } from "node:test";
import express from "express";
import { prisma } from "../src/lib/prisma.js";
import { createRateLimit } from "../src/middleware/rateLimit.js";
import { reserveInvoiceEmailAttempt } from "../src/routes/invoiceRoutes.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must point to the dedicated invoiceflow_constraint_test database.");
}
if (process.env.DATABASE_URL !== testDatabaseUrl) {
  throw new Error("DATABASE_URL and TEST_DATABASE_URL must both point to the dedicated integration database.");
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

const rateLimitScope = `integration:${randomUUID()}`;
let server: Server | undefined;

after(async () => {
  const activeServer = server;
  if (activeServer?.listening) {
    await new Promise<void>((resolve, reject) => {
      activeServer.close((error) => error ? reject(error) : resolve());
    });
  }
  await prisma.rateLimitBucket.deleteMany({ where: { scope: rateLimitScope } });
  await prisma.$disconnect();
});

test("PostgreSQL rate limits concurrent requests across a shared client IP", async () => {
  const app = express();
  app.post(
    "/limited",
    createRateLimit({ scope: rateLimitScope, limit: 2, windowMs: 60_000 }),
    (_req, res) => res.sendStatus(204)
  );
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test HTTP server has no TCP address.");
  const url = `http://127.0.0.1:${address.port}/limited`;
  const responses = await Promise.all(
    Array.from({ length: 5 }, () => fetch(url, { method: "POST" }))
  );

  assert.equal(responses.filter((response) => response.status === 204).length, 2);
  assert.equal(responses.filter((response) => response.status === 429).length, 3);
  assert.ok(Number(responses.find((response) => response.status === 429)?.headers.get("retry-after")) > 0);

  const bucket = await prisma.rateLimitBucket.findFirst({ where: { scope: rateLimitScope } });
  assert.equal(bucket?.count, 5);
});

test("invoice email cap is atomic and same-key retries do not consume additional slots", async () => {
  const suffix = randomUUID();
  let ownerId: string | undefined;

  try {
    const owner = await prisma.user.create({
      data: {
        email: `security-${suffix}@example.test`,
        name: "Rate Limit Integration",
        passwordHash: "unused",
        workspaces: { create: { name: `Rate Limit ${suffix}` } }
      },
      include: { workspaces: true }
    });
    ownerId = owner.id;
    const workspace = owner.workspaces[0];
    if (!workspace) throw new Error("Integration workspace was not created.");

    const client = await prisma.client.create({
      data: {
        workspaceId: workspace.id,
        name: "Email Limit Test",
        email: `client-${suffix}@example.test`
      }
    });
    const invoices = await Promise.all(
      Array.from({ length: 21 }, (_, index) => prisma.invoice.create({
        data: {
          workspaceId: workspace.id,
          clientId: client.id,
          number: `SEC-${suffix}-${index}`,
          amountCents: 1000
        }
      }))
    );
    const keys = invoices.map(() => randomUUID());
    const reservations = await Promise.all(
      invoices.map((invoice, index) => {
        const key = keys[index];
        if (!key) throw new Error("Email attempt key was not created.");
        return reserveInvoiceEmailAttempt(workspace.id, invoice.id, key);
      })
    );

    assert.equal(reservations.filter((result) => result.kind === "reserved").length, 20);
    const limitedIndex = reservations.findIndex((result) => result.kind === "limited");
    assert.notEqual(limitedIndex, -1);
    const limited = reservations[limitedIndex];
    if (!limited || limited.kind !== "limited") throw new Error("Email send limit was not enforced.");
    assert.ok(limited.retryAfterSeconds > 0);

    const existingIndex = reservations.findIndex((result) => result.kind === "reserved");
    assert.notEqual(existingIndex, -1);
    const retryKey = keys[existingIndex];
    const retryInvoice = invoices[existingIndex];
    if (!retryKey || !retryInvoice) throw new Error("Reserved invoice attempt was not found.");
    const retry = await reserveInvoiceEmailAttempt(
      workspace.id,
      retryInvoice.id,
      retryKey
    );
    assert.equal(retry.kind, "existing");
  } finally {
    if (ownerId) await prisma.user.delete({ where: { id: ownerId } });
  }
});
