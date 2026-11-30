import type { Server } from "node:http";

export async function gracefulShutdown(
  server: Server,
  stopBackgroundWork: () => void | Promise<void>,
  disconnectDatabase: () => Promise<void>
) {
  const shutdownWork = await Promise.allSettled([
    new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
    Promise.resolve().then(stopBackgroundWork)
  ]);
  try {
    const failure = shutdownWork.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  } finally {
    await disconnectDatabase();
  }
}
