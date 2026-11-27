import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";

const router = Router();

const invoiceSchema = z.object({
  clientId: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.string().default("usd"),
  dueDate: z.string().optional(),
  notes: z.string().optional()
});

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const invoices = await prisma.invoice.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    include: { client: true },
    orderBy: { createdAt: "desc" }
  });
  res.json({ invoices });
}));

router.post("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const input = invoiceSchema.parse(req.body);
  const entitlements = await getWorkspaceEntitlements(req.auth!.workspaceId);

  if (entitlements.invoiceLimit !== null) {
    const count = await prisma.invoice.count({ where: { workspaceId: req.auth!.workspaceId } });
    if (count >= entitlements.invoiceLimit) {
      return res.status(403).json({
        message: `Invoice limit reached for ${entitlements.planKey} plan (${entitlements.invoiceLimit}/month in plan definition; MVP uses total invoice count as stub limit). Upgrade to Pro for unlimited invoices.`,
        planKey: entitlements.planKey
      });
    }
  }

  const client = await prisma.client.findFirst({ where: { id: input.clientId, workspaceId: req.auth!.workspaceId } });
  if (!client) return res.status(404).json({ message: "Client not found" });

  const invoice = await prisma.invoice.create({
    data: {
      workspaceId: req.auth!.workspaceId,
      clientId: input.clientId,
      number: `INV-${randomUUID().slice(0, 8).toUpperCase()}`,
      amountCents: input.amountCents,
      currency: input.currency,
      dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
      notes: input.notes
    },
    include: { client: true }
  });
  res.status(201).json({ invoice });
}));

router.post("/:id/send", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const invoice = await prisma.invoice.findFirst({ where: { id, workspaceId: req.auth!.workspaceId }, include: { client: true } });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status: "SENT", sentAt: new Date() },
    include: { client: true }
  });
  console.log("[STUB:EMAIL] Invoice send requested", { invoiceId: invoice.id, to: invoice.client.email });
  res.json({ invoice: updated, stub: true, message: "Email sending is stubbed in this MVP. Add a real email provider to deliver invoices." });
}));

router.post("/:id/mark-paid", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const invoice = await prisma.invoice.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId }
  });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  if (invoice.status === "PAID") {
    return res.json({ invoice, message: "Invoice is already marked as paid." });
  }
  if (invoice.status !== "SENT" && invoice.status !== "OVERDUE") {
    return res.status(409).json({ message: "Only sent or overdue invoices can be marked as paid." });
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status: "PAID", paidAt: new Date() }
  });
  res.json({ invoice: updated, message: "Payment recorded. No payment was collected." });
}));

router.post("/:id/pdf", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const invoice = await prisma.invoice.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { pdfGeneratedAt: new Date() }
  });
  console.log("[STUB:PDF] PDF generation requested", { invoiceId: invoice.id });
  res.json({ invoice: updated, stub: true, message: "PDF generation is stubbed in this MVP." });
}));

export default router;
