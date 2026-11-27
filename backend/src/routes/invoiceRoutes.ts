import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { env } from "../config/env.js";
import { deliverInvoiceEmail, InvoiceEmailError, renderInvoicePdf } from "../services/invoiceDelivery.js";

const router = Router();

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Due date must be a valid date");

function toStoredDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

const invoiceSchema = z.object({
  clientId: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.string().default("usd"),
  dueDate: dateOnlySchema.optional(),
  notes: z.string().optional()
});
const invoiceUpdateSchema = z.object({ dueDate: z.union([dateOnlySchema, z.null()]) }).strict();

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const invoices = await prisma.invoice.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    include: { client: true },
    orderBy: { createdAt: "desc" }
  });
  res.json({ invoices });
}));

router.post("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const parsedInput = invoiceSchema.safeParse(req.body);
  if (!parsedInput.success) {
    return res.status(400).json({ message: parsedInput.error.issues[0]?.message ?? "Invalid invoice details." });
  }
  const input = parsedInput.data;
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
      dueDate: input.dueDate ? toStoredDate(input.dueDate) : undefined,
      notes: input.notes
    },
    include: { client: true }
  });
  res.status(201).json({ invoice });
}));

router.post("/:id/send", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const invoice = await prisma.invoice.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId },
    include: { client: true, workspace: true }
  });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  if (invoice.status === "PAID" || invoice.status === "VOID") {
    return res.status(409).json({ message: "Paid or void invoices cannot be sent." });
  }
  if (env.emailProvider !== "resend" || !env.resendApiKey) {
    return res.status(503).json({ message: "Email delivery is not configured. Set EMAIL_PROVIDER=resend and configure RESEND_API_KEY in the backend environment." });
  }

  const pdf = await renderInvoicePdf(invoice);
  try {
    await deliverInvoiceEmail({
      apiKey: env.resendApiKey,
      from: env.emailFrom,
      to: invoice.client.email,
      invoiceNumber: invoice.number,
      workspaceName: invoice.workspace.name,
      pdf
    });
  } catch (error) {
    if (error instanceof InvoiceEmailError) {
      return res.status(502).json({ message: error.message });
    }
    throw error;
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      status: invoice.status === "DRAFT" ? "SENT" : invoice.status,
      sentAt: new Date(),
      pdfGeneratedAt: new Date()
    },
    include: { client: true }
  });
  res.json({ invoice: updated, message: `Invoice emailed to ${invoice.client.email}.` });
}));

router.patch("/:id", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsedInput = invoiceUpdateSchema.safeParse(req.body);
  if (!parsedInput.success) {
    return res.status(400).json({ message: parsedInput.error.issues[0]?.message ?? "Invalid invoice details." });
  }
  const input = parsedInput.data;
  const invoice = await prisma.invoice.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId }
  });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  if (invoice.status === "PAID" || invoice.status === "VOID") {
    return res.status(409).json({ message: "Due dates can only be changed on unpaid invoices." });
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { dueDate: input.dueDate === null ? null : toStoredDate(input.dueDate) },
    include: { client: true }
  });
  res.json({ invoice: updated });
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
  const invoice = await prisma.invoice.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId },
    include: { client: true, workspace: true }
  });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });
  const pdf = await renderInvoicePdf(invoice);
  await prisma.invoice.update({
    where: { id: invoice.id },
    data: { pdfGeneratedAt: new Date() }
  });
  const filename = `${invoice.number.replace(/[^a-zA-Z0-9._-]/g, "-")}.pdf`;
  res.type("application/pdf").attachment(filename).send(pdf);
}));

export default router;
