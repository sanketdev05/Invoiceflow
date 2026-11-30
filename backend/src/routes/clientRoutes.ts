import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getPaginationMetadata, paginationQuerySchema } from "../utils/pagination.js";

const router = Router();

const clientListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional()
}).strict();

const clientSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  company: z.string().trim().max(120).optional()
}).strict();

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
  res.status(201).json({ client });
}));

export default router;
