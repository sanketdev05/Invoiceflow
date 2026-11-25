import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import {
  createCheckout,
  ensureWorkspaceSubscription,
  triggerMockCancellation,
  triggerMockCheckoutComplete,
  triggerMockPaymentFailure
} from "../services/subscriptionService.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { enforceGracePeriods } from "../jobs/gracePeriodJob.js";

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
  res.json({ subscription, entitlements });
}));

const checkoutSchema = z.object({ planKey: z.enum(["PRO", "BUSINESS"]) });

router.post("/checkout", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const { planKey } = checkoutSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ message: "User not found" });
  const session = await createCheckout(req.auth!.workspaceId, user.id, user.email, planKey);
  res.json({ checkout: session });
}));

router.post("/mock/complete-checkout", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const result = await triggerMockCheckoutComplete(req.auth!.workspaceId);
  res.json({ ok: true, result });
}));

router.post("/mock/fail-payment", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const result = await triggerMockPaymentFailure(req.auth!.workspaceId);
  res.json({ ok: true, result });
}));

router.post("/mock/cancel-subscription", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const result = await triggerMockCancellation(req.auth!.workspaceId);
  res.json({ ok: true, result });
}));

router.post("/mock/enforce-grace-period", requireAuth, asyncHandler(async (_req: AuthedRequest, res) => {
  const result = await enforceGracePeriods();
  res.json({ ok: true, result });
}));

export default router;
