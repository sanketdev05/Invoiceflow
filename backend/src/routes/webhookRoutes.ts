import { Router } from "express";
import { BillingProvider } from "@prisma/client";
import { getBillingProvider } from "../billing/index.js";
import { processNormalizedEvent } from "../services/subscriptionService.js";

const router = Router();

router.post("/billing", async (req, res) => {
  try {
    const provider = getBillingProvider();
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body));
    const result = await provider.verifyAndParseWebhook(rawBody, req.headers as Record<string, string | string[] | undefined>);
    if (!result.valid) {
      return res.status(400).json({ message: result.error ?? "Invalid webhook signature" });
    }

    const events = result.normalizedEvents ?? [];
    for (const event of events) {
      await processNormalizedEvent(provider.name as BillingProvider, event);
    }

    return res.json({ received: true, processed: events.length });
  } catch (err) {
    console.error("Webhook processing failed", err);
    return res.status(500).json({ message: "Webhook processing failed" });
  }
});

export default router;
