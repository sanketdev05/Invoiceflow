import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getPaginationMetadata, paginationQuerySchema } from "../utils/pagination.js";
import { EmailVerificationPurpose } from "@prisma/client";
import { createEmailVerification } from "../services/emailVerificationService.js";
import { createRateLimit } from "../middleware/rateLimit.js";

const router = Router();
const clientVerificationRateLimit = createRateLimit({ scope: "client:email-verification-request", limit: 5, windowMs: 60 * 60 * 1000 });

const clientListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional()
}).strict();

const clientSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  company: z.string().trim().max(120).optional()
}).strict();

export const clientUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()).optional(),
  company: z.string().trim().max(120).nullable().optional()
}).strict().refine((input) => Object.keys(input).length > 0, {
  message: "At least one client field is required."
});

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const { page, pageSize, search } = clientListQuerySchema.parse(req.query);
  const where = {
    workspaceId: req.auth!.workspaceId,
    ...(search ? {
      OR: [
        { name: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
        { company: { contains: search, mode: "insensitive" as const } }
      ]
    } : {})
  };
  const [clients, totalItems] = await Promise.all([
    prisma.client.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize
    }),
    prisma.client.count({ where })
  ]);
  res.json({ clients, pagination: getPaginationMetadata(page, pageSize, totalItems) });
}));

router.post("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const input = clientSchema.parse(req.body);
  const client = await prisma.client.create({
    data: { ...input, workspaceId: req.auth!.workspaceId }
  });
  let verificationEmailSent = true;
  try {
    await createEmailVerification({
      purpose: EmailVerificationPurpose.CLIENT,
      email: client.email,
      clientId: client.id
    });
  } catch {
    verificationEmailSent = false;
  }
  res.status(201).json({ client, verificationEmailSent });
}));

router.patch("/:id", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const input = clientUpdateSchema.parse(req.body);
  const client = await prisma.client.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId }
  });
  if (!client) return res.status(404).json({ message: "Client not found" });

  const emailChanged = input.email !== undefined && input.email !== client.email;
  const updated = await prisma.client.update({
    where: { id: client.id },
    data: {
      ...input,
      ...(emailChanged ? { emailVerifiedAt: null } : {})
    }
  });

  let verificationEmailSent = false;
  if (emailChanged) {
    try {
      await createEmailVerification({
        purpose: EmailVerificationPurpose.CLIENT,
        email: updated.email,
        clientId: updated.id
      });
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }
  }

  res.json({ client: updated, verificationEmailSent });
}));

router.post("/:id/email-verification/request", requireAuth, clientVerificationRateLimit, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const client = await prisma.client.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId }
  });
  if (!client) return res.status(404).json({ message: "Client not found" });
  try {
    await createEmailVerification({
      purpose: EmailVerificationPurpose.CLIENT,
      email: client.email,
      clientId: client.id
    });
    res.json({ sent: true, email: client.email });
  } catch {
    res.status(503).json({ sent: false, message: "Transactional email delivery is unavailable." });
  }
}));

export default router;
