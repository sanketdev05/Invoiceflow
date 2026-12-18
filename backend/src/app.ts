import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { errorHandler } from "./middleware/error.js";
import authRoutes from "./routes/authRoutes.js";
import billingRoutes from "./routes/billingRoutes.js";
import webhookRoutes from "./routes/webhookRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import clientRoutes from "./routes/clientRoutes.js";
import invoiceRoutes from "./routes/invoiceRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import workspaceRoutes from "./routes/workspaceRoutes.js";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import { csrfProtection, csrfTokenResponse, securityHeaders } from "./middleware/security.js";
import { logger, requestLogger } from "./utils/logger.js";
import settingsRoutes from "./routes/settingsRoutes.js";
import gmailRoutes from "./routes/gmailRoutes.js";

export function createApp(checkDatabase: () => Promise<unknown> = () => prisma.$queryRaw`SELECT 1`) {
  const app = express();
  app.set("trust proxy", env.trustedProxies);

  app.use(requestLogger);
  app.use(securityHeaders());
  app.use(cors({ origin: env.clientUrl, credentials: true }));
  app.use("/api/webhooks", express.raw({ type: "application/json" }), webhookRoutes);
  app.use(express.json());
  app.use(cookieParser());
  app.use(csrfProtection());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "invoiceflow-backend" });
  });

  app.get("/api/ready", async (_req, res) => {
    try {
      await checkDatabase();
      return res.json({ ok: true, checks: { database: "ready" } });
    } catch (error) {
      logger.error("readiness_database_check_failed", { error: error instanceof Error ? error.message : String(error) });
      return res.status(503).json({ ok: false, checks: { database: "unavailable" } });
    }
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/settings", settingsRoutes);
  app.use("/api/gmail", gmailRoutes);
  app.use("/api/workspaces", workspaceRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/billing", billingRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/clients", clientRoutes);
  app.use("/api/invoices", invoiceRoutes);
  app.use("/api/analytics", analyticsRoutes);

  app.use(errorHandler);
  return app;
}
