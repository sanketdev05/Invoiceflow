import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { gracefulShutdown } from "../src/utils/gracefulShutdown.js";
import { setDownloadCacheHeaders } from "../src/middleware/security.js";
import { isBillingEventStaleOrEqual } from "../src/services/subscriptionService.js";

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

test("Gmail OAuth callback requires an authenticated browser session", async () => {
  const server = await listen(createApp(async () => undefined));
  try {
    const response = await fetch(`${server.baseUrl}/api/gmail/oauth/callback?state=test&code=test`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.server.close((error) => error ? reject(error) : resolve()));
  }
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
