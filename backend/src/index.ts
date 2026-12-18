import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { startGracePeriodJob } from "./jobs/gracePeriodJob.js";
import { gracefulShutdown } from "./utils/gracefulShutdown.js";
import { logger } from "./utils/logger.js";

async function main() {
  await prisma.$connect();
  logger.info("database_connected");

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info("backend_started", { port: env.port });
  });

  const gracePeriodJob = startGracePeriodJob();
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = () => {
    if (!shutdownPromise) {
      shutdownPromise = gracefulShutdown(
        server,
        () => gracePeriodJob.stop(),
        () => prisma.$disconnect()
      );
    }
    return shutdownPromise;
  };

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      logger.info("shutdown_started", { signal });
      void shutdown().catch((err) => {
        logger.error("graceful_shutdown_failed", { error: err instanceof Error ? err.message : String(err) });
        process.exitCode = 1;
      });
    });
  }
}

main().catch((err) => {
  logger.error("backend_start_failed", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
