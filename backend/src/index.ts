import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { startGracePeriodJob } from "./jobs/gracePeriodJob.js";

async function main() {
  await prisma.$connect();
  console.log("Connected to database");

  const app = createApp();
  app.listen(env.port, () => {
    console.log(`InvoiceFlow backend listening on http://localhost:${env.port}`);
  });

  startGracePeriodJob();
}

main().catch((err) => {
  console.error("Failed to start backend", err);
  process.exit(1);
});
