import { Router } from "express";
import { z } from "zod";
import { logger } from "../utils/logger.js";
import { getBillingProvider } from "../billing/index.js";
import { normalizedBillingEventSchema } from "../billing/types.js";
import {
  InvalidWebhookEventError,
  processNormalizedEvent,
  WebhookRecordsNotReadyError
} from "../services/subscriptionService.js";

const router = Router();

router.post("/billing", async (req, res) => {
  try {
    const provider = getBillingProvider();
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body));
    const result = await provider.verifyAndParseWebhook(rawBody, req.headers as Record<string, string | string[] | undefined>);
    if (!result.valid) {
      return res.status(400).json({ message: result.error ?? "Invalid webhook signature" });
    }

    const parsedEvents = z.array(normalizedBillingEventSchema).safeParse(result.normalizedEvents ?? []);
    if (!parsedEvents.success) {
      return res.status(400).json({ message: "Invalid webhook event payload" });
    }

    for (const event of parsedEvents.data) {
      if (event.provider !== provider.name) {
        return res.status(400).json({ message: "Webhook event provider does not match the configured provider." });
      }
      await processNormalizedEvent(provider.name, event);
    }

    return res.json({ received: true, processed: parsedEvents.data.length });
  } catch (err) {
    if (err instanceof InvalidWebhookEventError) {
      return res.status(400).json({ message: err.message });
    }
    if (err instanceof WebhookRecordsNotReadyError) {
      res.setHeader("Retry-After", "30");
      return res.status(503).json({ message: "Webhook billing records are not ready. Retry delivery." });
    }
    logger.error("webhook_processing_failed", { error: err instanceof Error ? err.message : String(err) });
    return res.status(500).json({ message: "Webhook processing failed" });
  }
});

export default router;
