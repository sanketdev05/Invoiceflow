import type { Server } from "node:http";

export async function gracefulShutdown(
  server: Server,
  stopBackgroundWork: () => void | Promise<void>,
  disconnectDatabase: () => Promise<void>,
  shutdownTimeoutMs = 30_000
) {
  const closeServer = new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  const stopWork = Promise.resolve().then(stopBackgroundWork);
  const timeout = new Promise<"timed-out">((resolve) => {
    setTimeout(() => {
      resolve("timed-out");
    }, shutdownTimeoutMs).unref?.();
  });

  const shutdownWork = await Promise.race([
    Promise.allSettled([closeServer, stopWork]).then(() => "settled" as const),
    timeout
  ]);
  try {
    if (shutdownWork === "timed-out") {
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      throw new Error(`Graceful shutdown timed out after ${shutdownTimeoutMs}ms.`);
    }
    const failures = await Promise.allSettled([closeServer, stopWork]);
    const failure = failures.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  } finally {
    await disconnectDatabase();
  }
}
