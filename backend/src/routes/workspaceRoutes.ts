import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { createAuthSessionRecord, setAuthCookie, signAuthToken } from "../utils/auth.js";
import { ensureWorkspaceSubscription } from "../services/subscriptionService.js";

const router = Router();

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const workspaces = await prisma.workspace.findMany({
    where: { ownerId: req.auth!.userId },
    select: { id: true, name: true },
    orderBy: { createdAt: "asc" }
  });
  res.json({ workspaces });
}));

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(100)
}).strict();

router.post("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const input = createWorkspaceSchema.parse(req.body);
  const provisioned = await prisma.$transaction(async (transaction) => {
    const workspace = await transaction.workspace.create({
      data: { name: input.name, ownerId: req.auth!.userId }
    });
    await ensureWorkspaceSubscription(workspace.id, transaction);
    const session = await createAuthSessionRecord(req.auth!.userId, transaction);
    return { workspace, sessionId: session.sessionId };
  });

  const token = signAuthToken({
    userId: req.auth!.userId,
    workspaceId: provisioned.workspace.id,
    email: req.auth!.email,
    sessionId: provisioned.sessionId
  });
  setAuthCookie(res, token);

  const workspaces = await prisma.workspace.findMany({
    where: { ownerId: req.auth!.userId },
    select: { id: true, name: true },
    orderBy: { createdAt: "asc" }
  });
  res.status(201).json({ workspace: provisioned.workspace, workspaces });
}));

router.post("/:id/select", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const workspace = await prisma.workspace.findFirst({
    where: { id, ownerId: req.auth!.userId }
  });
  if (!workspace) return res.status(404).json({ message: "Workspace not found" });

  const session = await prisma.$transaction(async (transaction) => {
    await ensureWorkspaceSubscription(workspace.id, transaction);
    return createAuthSessionRecord(req.auth!.userId, transaction);
  });
  const token = signAuthToken({
    userId: req.auth!.userId,
    workspaceId: workspace.id,
    email: req.auth!.email,
    sessionId: session.sessionId
  });
  setAuthCookie(res, token);
  res.json({ workspace });
}));

export default router;
