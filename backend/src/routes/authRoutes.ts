import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { clearAuthCookie, hashPassword, setAuthCookie, signAuthToken, verifyPassword } from "../utils/auth.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { ensureWorkspaceSubscription } from "../services/subscriptionService.js";

const router = Router();

const registerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  workspaceName: z.string().min(1).optional()
});

router.post("/register", asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (existing) return res.status(409).json({ message: "Email already registered" });

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email.toLowerCase(),
      passwordHash,
      workspace: {
        create: {
          name: input.workspaceName || `${input.name}'s Workspace`
        }
      }
    },
    include: { workspace: true }
  });

  if (!user.workspace) throw new Error("Workspace creation failed");
  await ensureWorkspaceSubscription(user.workspace.id);

  const token = signAuthToken({ userId: user.id, workspaceId: user.workspace.id, email: user.email });
  setAuthCookie(res, token);
  return res.status(201).json({ user: { id: user.id, name: user.name, email: user.email }, workspace: user.workspace });
}));

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

router.post("/login", asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() }, include: { workspace: true } });
  if (!user || !user.workspace) return res.status(401).json({ message: "Invalid credentials" });
  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  await ensureWorkspaceSubscription(user.workspace.id);
  const token = signAuthToken({ userId: user.id, workspaceId: user.workspace.id, email: user.email });
  setAuthCookie(res, token);
  return res.json({ user: { id: user.id, name: user.name, email: user.email }, workspace: user.workspace });
}));

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    include: { workspace: { include: { subscription: { include: { plan: true } } } } }
  });
  if (!user) return res.status(404).json({ message: "User not found" });
  return res.json({ user: { id: user.id, name: user.name, email: user.email }, workspace: user.workspace });
}));

export default router;
