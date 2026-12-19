import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  type AuthTokenPayload,
  clearAuthCookie,
  createAuthSessionRecord,
  hashPassword,
  passwordBytes,
  revokeAuthSession,
  setAuthCookie,
  signAuthToken,
  verifyAuthToken,
  verifyPassword
} from "../utils/auth.js";
import { csrfTokenResponse } from "../middleware/security.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { createRateLimit } from "../middleware/rateLimit.js";
import { ensureWorkspaceSubscription } from "../services/subscriptionService.js";
import { env } from "../config/env.js";
import { EmailVerificationPurpose } from "@prisma/client";
import {
  createEmailVerification,
  resetPasswordWithToken,
  verifyEmailToken,
  verifyPasswordResetOtp
} from "../services/emailVerificationService.js";

const router = Router();
const loginRateLimit = createRateLimit({ scope: "auth:login", limit: 10, windowMs: 15 * 60 * 1000 });
const registrationRateLimit = createRateLimit({ scope: "auth:register", limit: 5, windowMs: 60 * 60 * 1000 });
const passwordResetRequestRateLimit = createRateLimit({ scope: "auth:password-reset-request", limit: 5, windowMs: 60 * 60 * 1000 });
const emailVerificationRequestRateLimit = createRateLimit({ scope: "auth:email-verification-request", limit: 5, windowMs: 60 * 60 * 1000 });
const passwordSchema = z.string()
  .max(72)
  .refine((password) => passwordBytes(password) <= 72, "Password must not exceed 72 UTF-8 bytes.");

router.get("/csrf", csrfTokenResponse);

const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  password: passwordSchema.min(8),
  workspaceName: z.string().trim().min(1).max(100).optional()
}).strict();

router.post("/register", registrationRateLimit, asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) return res.status(409).json({ message: "Email already registered" });

  const passwordHash = await hashPassword(input.password);
  const provisioned = await prisma.$transaction(async (transaction) => {
    const user = await transaction.user.create({
      data: {
        name: input.name,
        email: input.email,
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
    await ensureWorkspaceSubscription(workspace.id, transaction);
    const session = await createAuthSessionRecord(user.id, transaction);
    return { user, workspace, sessionId: session.sessionId };
  });

  const { user, workspace } = provisioned;
  let verificationEmailSent = true;
  try {
    await createEmailVerification({
      purpose: EmailVerificationPurpose.ACCOUNT,
      email: user.email,
      userId: user.id
    });
  } catch {
    verificationEmailSent = false;
  }
  const token = signAuthToken({
    userId: user.id,
    workspaceId: workspace.id,
    email: user.email,
    sessionId: provisioned.sessionId
  });
  setAuthCookie(res, token);
  return res.status(201).json({
    user: { id: user.id, name: user.name, email: user.email, pendingEmail: null, emailVerifiedAt: null },
    workspace,
    workspaces: user.workspaces,
    verificationEmailSent
  });
}));

const loginSchema = z.object({
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  password: passwordSchema.min(1),
  workspaceId: z.string().trim().min(1).max(64).optional()
}).strict();

router.post("/login", loginRateLimit, asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email }, include: { workspaces: true } });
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

  const session = await prisma.$transaction(async (transaction) => {
    await ensureWorkspaceSubscription(workspace.id, transaction);
    return createAuthSessionRecord(user.id, transaction);
  });
  const token = signAuthToken({
    userId: user.id,
    workspaceId: workspace.id,
    email: user.email,
    sessionId: session.sessionId
  });
  setAuthCookie(res, token);
  return res.json({
    user: { id: user.id, name: user.name, email: user.email, pendingEmail: user.pendingEmail, emailVerifiedAt: user.emailVerifiedAt },
    workspace,
    workspaces: user.workspaces
  });
}));

router.post("/email-verification/request", requireAuth, emailVerificationRequestRateLimit, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
  if (!user) return res.status(404).json({ message: "User not found" });
  const email = user.pendingEmail || user.email;
  const purpose = user.pendingEmail ? EmailVerificationPurpose.EMAIL_CHANGE : EmailVerificationPurpose.ACCOUNT;
  try {
    await createEmailVerification({ purpose, email, userId: user.id });
    res.json({ sent: true, email });
  } catch {
    res.status(503).json({ sent: false, message: "Transactional email delivery is unavailable." });
  }
}));

router.get("/email-verification/verify/:token", asyncHandler(async (req, res) => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const result = await verifyEmailToken(token);
  res.json({ verified: true, alreadyVerified: result.alreadyVerified, purpose: result.purpose });
}));

router.post("/password-reset/request", passwordResetRequestRateLimit, asyncHandler(async (req, res) => {
  const input = z.object({
    email: z.string().trim().max(254).email().transform((email) => email.toLowerCase())
  }).strict().parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (user) {
    try {
      await createEmailVerification({
        purpose: EmailVerificationPurpose.PASSWORD_RESET,
        email: user.email,
        userId: user.id
      });
    } catch {
      // Preserve the public enumeration-safe response on delivery outages.
    }
  }
  res.json({ sent: true });
}));

router.post("/password-reset/verify", asyncHandler(async (req, res) => {
  const input = z.object({
    otp: z.string().regex(/^\d{6}$/, "OTP must contain 6 digits")
  }).strict().parse(req.body);
  await verifyPasswordResetOtp(input.otp);
  res.json({ verified: true });
}));

router.post("/password-reset/reset", asyncHandler(async (req, res) => {
  const input = z.object({
    otp: z.string().regex(/^\d{6}$/, "OTP must contain 6 digits").optional(),
    token: z.string().min(20).max(512).optional(),
    newPassword: z.string().min(8).max(72).refine(
      (password) => passwordBytes(password) <= 72,
      "Password must not exceed 72 UTF-8 bytes."
    )
  }).strict().refine((value) => Boolean(value.otp || value.token), "An OTP or reset token is required.")
    .parse(req.body);
  await resetPasswordWithToken(input.otp ?? input.token!, input.newPassword);
  res.json({ reset: true });
}));

router.post("/logout", asyncHandler(async (req, res) => {
  const token = req.cookies?.[env.cookieName];
  if (token) {
    let claims: AuthTokenPayload | undefined;
    try {
      claims = verifyAuthToken(token);
    } catch {
      claims = undefined;
    }
    if (claims) await revokeAuthSession(claims.sessionId, claims.userId);
  }
  clearAuthCookie(res);
  return res.json({ ok: true });
}));

router.get("/me", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    include: { workspaces: { include: { subscription: { include: { plan: true } } } } }
  });
  if (!user) return res.status(404).json({ message: "User not found" });
  const workspace = user.workspaces.find((candidate) => candidate.id === req.auth!.workspaceId);
  if (!workspace) return res.status(403).json({ message: "Active workspace is not available to this account" });
  return res.json({
    user: { id: user.id, name: user.name, email: user.email, pendingEmail: user.pendingEmail, emailVerifiedAt: user.emailVerifiedAt },
    workspace,
    workspaces: user.workspaces.map(({ id, name }) => ({ id, name }))
  });
}));

export default router;
