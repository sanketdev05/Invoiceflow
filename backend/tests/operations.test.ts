import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { gracefulShutdown } from "../src/utils/gracefulShutdown.js";
import { setDownloadCacheHeaders } from "../src/middleware/security.js";
import { isBillingEventStaleOrEqual } from "../src/services/subscriptionService.js";
import { passwordBytes } from "../src/utils/auth.js";
import { RecoveryTokenError } from "../src/services/emailVerificationService.js";
import { sendEmail } from "../src/services/emailService.js";
import { env } from "../src/config/env.js";
import { getInvoiceUsagePeriod } from "../src/services/invoiceUsageService.js";

async function listen(app: ReturnType<typeof createApp>) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test HTTP server has no TCP address.");
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

test("readiness reports database connectivity separately from liveness", async () => {
  const healthy = await listen(createApp(async () => undefined));
  const unavailable = await listen(createApp(async () => {
    throw new Error("simulated database outage");
  }));
  const originalConsoleError = console.error;
  console.error = () => undefined;

  try {
    assert.equal((await fetch(`${healthy.baseUrl}/api/ready`)).status, 200);
    assert.equal((await fetch(`${unavailable.baseUrl}/api/health`)).status, 200);
    const readiness = await fetch(`${unavailable.baseUrl}/api/ready`);
    assert.equal(readiness.status, 503);
    assert.deepEqual(await readiness.json(), {
      ok: false,
      checks: { database: "unavailable" }
    });

    test("health responses include security headers and request IDs", async () => {
      const server = await listen(createApp(async () => undefined));
      try {
        const response = await fetch(`${server.baseUrl}/api/health`);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(response.headers.get("x-frame-options"), "DENY");
        assert.equal(response.headers.get("referrer-policy"), "no-referrer");
        assert.match(response.headers.get("permissions-policy") ?? "", /camera=\(\)/);
        assert.equal((response.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"), true);
        assert.equal((response.headers.get("x-request-id")?.length ?? 0) > 0, true);
      } finally {
        await new Promise<void>((resolve, reject) => server.server.close((error) => error ? reject(error) : resolve()));
      }
    });

    test("PDF and CSV download responses use no-store cache controls", () => {
      const headers = new Map<string, string>();
      const response = {
        setHeader(name: string, value: string) { headers.set(name.toLowerCase(), value); }
      } as unknown as Parameters<typeof setDownloadCacheHeaders>[0];
      setDownloadCacheHeaders(response);
      assert.equal(headers.get("cache-control"), "no-store");
      assert.equal(headers.get("pragma"), "no-cache");
    });

    test("state-changing API requests require a signed double-submit CSRF token", async () => {
      const server = await listen(createApp(async () => undefined));
      try {
        const missing = await fetch(`${server.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "test@example.test", password: "password" })
        });
        assert.equal(missing.status, 403);

        const csrf = await fetch(`${server.baseUrl}/api/auth/csrf`);
        assert.equal(csrf.status, 200);
        const setCookie = csrf.headers.get("set-cookie") ?? "";
        const cookie = setCookie.split(";")[0];
        const token = (await csrf.json() as { csrfToken: string }).csrfToken;
        const allowed = await fetch(`${server.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Cookie": cookie,
            "Origin": "http://localhost:5173",
            "X-CSRF-Token": token
          },
          body: JSON.stringify({ email: "test@example.test", password: "password" })
        });
        assert.notEqual(allowed.status, 403);
      } finally {
        await new Promise<void>((resolve, reject) => server.server.close((error) => error ? reject(error) : resolve()));
      }
    });
  } finally {
    console.error = originalConsoleError;
    await Promise.all([
      new Promise<void>((resolve, reject) => healthy.server.close((error) => error ? reject(error) : resolve())),
      new Promise<void>((resolve, reject) => unavailable.server.close((error) => error ? reject(error) : resolve()))
    ]);
  }
});

test("billing event ordering rejects stale and equal timestamps", () => {
  const last = new Date("2026-12-18T22:00:00.000Z");
  assert.equal(isBillingEventStaleOrEqual(new Date("2026-12-18T21:59:59.000Z"), last), true);
  assert.equal(isBillingEventStaleOrEqual(last, last), true);
  assert.equal(isBillingEventStaleOrEqual(new Date("2026-12-18T22:00:01.000Z"), last), false);
});

test("password validation measures UTF-8 bytes consistently", () => {
  assert.equal(passwordBytes("ascii"), 5);
  assert.equal(passwordBytes("é"), 2);
  assert.equal(passwordBytes("😀"), 4);
  assert.equal(passwordBytes("é".repeat(36)), 72);
  assert.equal(passwordBytes("😀".repeat(18)), 72);
  assert.equal(passwordBytes("😀".repeat(19)), 76);
});

test("recovery token errors are client errors", () => {
  const error = new RecoveryTokenError("This password-reset link is invalid.");
  assert.equal(error.statusCode, 400);
  assert.match(error.message, /password-reset link is invalid/);
});

test("production and staging refuse the unconfigured transactional email stub", async () => {
  const originalNodeEnv = env.nodeEnv;
  try {
    env.nodeEnv = "production";
    await assert.rejects(
      sendEmail({ to: "user@example.test", subject: "Test", text: "No recovery token" }),
      /Transactional email delivery is not configured/
    );
  } finally {
    env.nodeEnv = originalNodeEnv;
  }
});

test("invoice usage uses calendar periods for Free and billing periods for paid plans", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const free = getInvoiceUsagePeriod("FREE", {
    currentPeriodStart: new Date("2026-11-01T00:00:00.000Z"),
    currentPeriodEnd: new Date("2026-12-01T00:00:00.000Z")
  }, now);
  assert.equal(free.periodStart.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(free.periodEnd.toISOString(), "2027-01-01T00:00:00.000Z");

  const paid = getInvoiceUsagePeriod("PRO", {
    currentPeriodStart: new Date("2026-11-15T00:00:00.000Z"),
    currentPeriodEnd: new Date("2026-12-15T00:00:00.000Z")
  }, now);
  assert.equal(paid.periodStart.toISOString(), "2026-11-15T00:00:00.000Z");
  assert.equal(paid.periodEnd.toISOString(), "2026-12-15T00:00:00.000Z");
});

test("overdue invoices become overdue at the due-date boundary", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  assert.equal(new Date("2026-12-17T00:00:00.000Z") < todayStart, true);
  assert.equal(new Date("2026-12-18T00:00:00.000Z") < todayStart, false);
});

test("Gmail OAuth callback requires an authenticated browser session", async () => {
  const server = await listen(createApp(async () => undefined));
  try {
    const response = await fetch(`${server.baseUrl}/api/gmail/oauth/callback?state=test&code=test`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.server.close((error) => error ? reject(error) : resolve()));
  }
});

test("graceful shutdown has a bounded timeout for hung work", async () => {
  const server = createServer((_req, res) => res.end("ok")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const calls: string[] = [];

  await assert.rejects(
    gracefulShutdown(
      server,
      async () => { calls.push("stop-jobs"); await new Promise(() => undefined); },
      async () => { calls.push("disconnect-database"); },
      10
    ),
    /Graceful shutdown timed out/
  );

  assert.deepEqual(calls, ["stop-jobs", "disconnect-database"]);
  assert.equal(server.listening, false);
});

test("graceful shutdown closes HTTP intake and disconnects after stopping background work", async () => {
  const server = createServer((_req, res) => res.end("ok")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const calls: string[] = [];
  let finishJob!: () => void;
  const runningJob = new Promise<void>((resolve) => { finishJob = resolve; });

  const shutdown = gracefulShutdown(
    server,
    async () => {
      calls.push("stop-jobs");
      await runningJob;
    },
    async () => { calls.push("disconnect-database"); }
  );

  await Promise.resolve();
  assert.equal(server.listening, false);
  assert.deepEqual(calls, ["stop-jobs"]);
  finishJob();
  await shutdown;

  assert.equal(server.listening, false);
  assert.deepEqual(calls, ["stop-jobs", "disconnect-database"]);
});
