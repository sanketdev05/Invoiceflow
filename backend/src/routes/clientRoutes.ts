import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";

const router = Router();

const clientSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  company: z.string().optional()
});

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const clients = await prisma.client.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    orderBy: { createdAt: "desc" }
  });
  res.json({ clients });
}));

router.post("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const input = clientSchema.parse(req.body);
  const client = await prisma.client.create({
    data: { ...input, workspaceId: req.auth!.workspaceId }
  });
  res.status(201).json({ client });
}));

export default router;
