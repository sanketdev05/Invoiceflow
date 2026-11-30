import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { startGracePeriodJob } from "./jobs/gracePeriodJob.js";
import { gracefulShutdown } from "./utils/gracefulShutdown.js";

async function main() {
  await prisma.$connect();
  console.log("Connected to database");

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`InvoiceFlow backend listening on http://localhost:${env.port}`);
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
      console.log(`Received ${signal}; shutting down gracefully`);
      void shutdown().catch((err) => {
        console.error("Graceful shutdown failed", err);
        process.exitCode = 1;
      });
    });
  }
}

main().catch((err) => {
  console.error("Failed to start backend", err);
  process.exit(1);
});
