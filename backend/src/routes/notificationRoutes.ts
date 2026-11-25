import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";

const router = Router();

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.auth!.userId },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  res.json({ notifications });
}));

router.post("/:id/read", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const notification = await prisma.notification.updateMany({
    where: { id, userId: req.auth!.userId },
    data: { readAt: new Date() }
  });
  res.json({ ok: true, updated: notification.count });
}));

export default router;
