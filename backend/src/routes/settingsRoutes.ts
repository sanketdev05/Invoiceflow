import { Router } from "express";
import { z } from "zod";
import { EmailVerificationPurpose } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { hashPassword, passwordBytes, verifyPassword } from "../utils/auth.js";
import { createEmailVerification } from "../services/emailVerificationService.js";
import { createRateLimit } from "../middleware/rateLimit.js";

const router = Router();
const sensitiveChangeRateLimit = createRateLimit({ scope: "settings:sensitive-change", limit: 5, windowMs: 60 * 60 * 1000 });

const profileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  currentPassword: z.string().max(72).refine(
    (password) => passwordBytes(password) <= 72,
    "Password must not exceed 72 UTF-8 bytes."
  ).optional()
}).strict();

router.patch("/profile", requireAuth, sensitiveChangeRateLimit, asyncHandler(async (req: AuthedRequest, res) => {
  const input = profileSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ message: "User not found" });

  if (input.email !== user.email) {
    if (!input.currentPassword) {
      return res.status(400).json({ message: "Current password is required to change email" });
    }
    if (!await verifyPassword(input.currentPassword, user.passwordHash)) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) return res.status(409).json({ message: "Email address is already in use" });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      name: input.name,
      ...(input.email === user.email
        ? (user.pendingEmail ? { pendingEmail: null, emailVerifiedAt: new Date() } : {})
        : { pendingEmail: input.email, emailVerifiedAt: null })
    }
  });

  let verificationEmailSent = true;
  if (input.email !== user.email) {
    try {
      await prisma.emailVerification.deleteMany({
        where: { userId: user.id, purpose: EmailVerificationPurpose.PASSWORD_RESET, verifiedAt: null }
      });
      await createEmailVerification({
        purpose: EmailVerificationPurpose.EMAIL_CHANGE,
        email: input.email,
        userId: user.id
      });
    } catch {
      verificationEmailSent = false;
    }
  }

  res.json({
    user: {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      pendingEmail: updated.pendingEmail,
      emailVerifiedAt: updated.emailVerifiedAt
    },
    verificationEmailSent
  });
}));

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(72).refine(
    (password) => passwordBytes(password) <= 72,
    "Password must not exceed 72 UTF-8 bytes."
  ),
  newPassword: z.string().min(8).max(72).refine(
    (password) => passwordBytes(password) <= 72,
    "Password must not exceed 72 UTF-8 bytes."
  )
}).strict();

router.patch("/password", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const input = passwordSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ message: "User not found" });
  if (!await verifyPassword(input.currentPassword, user.passwordHash)) {
    return res.status(400).json({ message: "Current password is incorrect" });
  }
  await prisma.$transaction(async (transaction) => {
    await transaction.emailVerification.deleteMany({
      where: { userId: user.id, purpose: EmailVerificationPurpose.PASSWORD_RESET, verifiedAt: null }
    });
    await transaction.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(input.newPassword) }
    });
    await transaction.authSession.updateMany({
      where: { userId: user.id, id: { not: req.auth!.sessionId }, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  });
  res.json({ updated: true });
}));

const workspaceSchema = z.object({
  name: z.string().trim().min(1).max(100)
}).strict();

router.patch("/workspace/:id", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const input = workspaceSchema.parse(req.body);
  const workspace = await prisma.workspace.findFirst({
    where: { id, ownerId: req.auth!.userId }
  });
  if (!workspace) return res.status(404).json({ message: "Workspace not found" });
  const updated = await prisma.workspace.update({
    where: { id: workspace.id },
    data: { name: input.name }
  });
  res.json({ workspace: updated });
}));

export default router;
