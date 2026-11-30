import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { gracefulShutdown } from "../src/utils/gracefulShutdown.js";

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
  } finally {
    console.error = originalConsoleError;
    await Promise.all([
      new Promise<void>((resolve, reject) => healthy.server.close((error) => error ? reject(error) : resolve())),
      new Promise<void>((resolve, reject) => unavailable.server.close((error) => error ? reject(error) : resolve()))
    ]);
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
