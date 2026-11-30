import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { clearAuthCookie, hashPassword, setAuthCookie, signAuthToken, verifyPassword } from "../utils/auth.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { createRateLimit } from "../middleware/rateLimit.js";
import { ensureWorkspaceSubscription } from "../services/subscriptionService.js";

const router = Router();
const loginRateLimit = createRateLimit({ scope: "auth:login", limit: 10, windowMs: 15 * 60 * 1000 });
const registrationRateLimit = createRateLimit({ scope: "auth:register", limit: 5, windowMs: 60 * 60 * 1000 });

const registerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  workspaceName: z.string().min(1).optional()
});

router.post("/register", registrationRateLimit, asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (existing) return res.status(409).json({ message: "Email already registered" });

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email.toLowerCase(),
      passwordHash,
      workspaces: {
        create: {
          name: input.workspaceName || `${input.name}'s Workspace`
        }
      }
    },
    include: { workspaces: true }
  });

  const workspace = user.workspaces[0];
  if (!workspace) throw new Error("Workspace creation failed");
  await ensureWorkspaceSubscription(workspace.id);

  const token = signAuthToken({ userId: user.id, workspaceId: workspace.id, email: user.email });
  setAuthCookie(res, token);
  return res.status(201).json({ user: { id: user.id, name: user.name, email: user.email }, workspace, workspaces: user.workspaces });
}));

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  workspaceId: z.string().min(1).optional()
});

router.post("/login", loginRateLimit, asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() }, include: { workspaces: true } });
  if (!user || user.workspaces.length === 0) return res.status(401).json({ message: "Invalid credentials" });
  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  if (!input.workspaceId && user.workspaces.length > 1) {
    clearAuthCookie(res);
    return res.json({
      workspaceSelectionRequired: true,
      workspaces: user.workspaces.map(({ id, name }) => ({ id, name }))
    });
  }

  const workspace = input.workspaceId
    ? user.workspaces.find((candidate) => candidate.id === input.workspaceId)
    : user.workspaces[0];
  if (!workspace) return res.status(403).json({ message: "Workspace is not available to this account" });

  await ensureWorkspaceSubscription(workspace.id);
  const token = signAuthToken({ userId: user.id, workspaceId: workspace.id, email: user.email });
  setAuthCookie(res, token);
  return res.json({
    user: { id: user.id, name: user.name, email: user.email },
    workspace,
    workspaces: user.workspaces
  });
}));

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    include: { workspaces: { include: { subscription: { include: { plan: true } } } } }
  });
  if (!user) return res.status(404).json({ message: "User not found" });
  const workspace = user.workspaces.find((candidate) => candidate.id === req.auth!.workspaceId);
  if (!workspace) return res.status(403).json({ message: "Active workspace is not available to this account" });
  return res.json({
    user: { id: user.id, name: user.name, email: user.email },
    workspace,
    workspaces: user.workspaces.map(({ id, name }) => ({ id, name }))
  });
}));

export default router;
