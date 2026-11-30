import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import {
  cancelWorkspaceSubscription,
  createCheckout,
  createBillingPortalSession,
  ensureWorkspaceSubscription
} from "../services/subscriptionService.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";

const router = Router();

router.get("/plans", asyncHandler(async (_req, res) => {
  const plans = await prisma.plan.findMany({ where: { isActive: true }, orderBy: { priceCents: "asc" } });
  res.json({ plans });
}));

router.get("/subscription", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  await ensureWorkspaceSubscription(req.auth!.workspaceId);
  const subscription = await prisma.subscription.findUnique({
    where: { workspaceId: req.auth!.workspaceId },
    include: { plan: true }
  });
  const entitlements = await getWorkspaceEntitlements(req.auth!.workspaceId);
  res.json({
    subscription,
    entitlements,
    billingPortalAvailable: Boolean(env.stripeBillingPortalConfigurationId)
  });
}));

const checkoutSchema = z.object({ planKey: z.enum(["PRO", "BUSINESS"]) }).strict();

router.post("/checkout", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const { planKey } = checkoutSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ message: "User not found" });
  const session = await createCheckout(req.auth!.workspaceId, user.email, planKey);
  res.json({ checkout: session });
}));

router.post("/cancel", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const result = await cancelWorkspaceSubscription(req.auth!.workspaceId);
  res.json(result);
}));

router.post("/portal", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const url = await createBillingPortalSession(req.auth!.workspaceId);
  res.json({ url });
}));

export default router;
