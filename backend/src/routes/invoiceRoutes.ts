import { Response, Router } from "express";
import { InvoiceEmailDeliveryAttempt } from "@prisma/client";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { env } from "../config/env.js";
import {
  deliverInvoiceEmail,
  InvoiceEmailError,
  prepareInvoiceEmail,
  renderInvoicePdf
} from "../services/invoiceDelivery.js";

const router = Router();
const deliveryLeaseMs = 60_000;
const resendSafeRetryWindowMs = 23 * 60 * 60 * 1000;
const invoiceEmailLimit = 20;
const invoiceEmailWindowMs = 24 * 60 * 60 * 1000;

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Due date must be a valid date");

function toStoredDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

async function syncAcceptedInvoice(workspaceId: string, invoiceId: string, acceptedAt: Date) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, workspaceId } });
    if (!invoice) throw new Error("Invoice disappeared while recording email delivery.");

    const updated = await prisma.invoice.updateMany({
      where: { id: invoiceId, workspaceId, status: invoice.status },
      data: {
        ...(invoice.status === "DRAFT" ? { status: "SENT" } : {}),
        sentAt: acceptedAt,
        pdfGeneratedAt: acceptedAt
      }
    });
    if (updated.count) {
      return await prisma.invoice.findFirst({ where: { id: invoiceId, workspaceId } });
    }
  }
  throw new Error("Invoice changed repeatedly while recording email delivery.");
}

async function finalizeAcceptedDelivery(
  workspaceId: string,
  invoiceId: string,
  deliveryId: string,
  acceptedAt: Date
) {
  const updatedInvoice = await syncAcceptedInvoice(workspaceId, invoiceId, acceptedAt);
  await prisma.invoiceEmailDeliveryAttempt.updateMany({
    where: { id: deliveryId, status: "ACCEPTED", activeInvoiceId: invoiceId },
    data: { activeInvoiceId: null, reconciledAt: new Date() }
  });
  const delivery = await prisma.invoiceEmailDeliveryAttempt.findUnique({ where: { id: deliveryId } });
  if (!delivery?.reconciledAt) {
    throw new Error("Accepted invoice email could not be reconciled.");
  }
  return updatedInvoice;
}

async function respondForExistingDelivery(
  res: Response,
  invoice: { id: string; workspaceId: string; client: { email: string } },
  delivery: InvoiceEmailDeliveryAttempt
) {
  if (delivery.status === "ACCEPTED") {
    if (!delivery.acceptedAt || !delivery.providerMessageId) {
      res.status(500).json({ message: "The accepted email attempt is missing reconciliation details." });
      return true;
    }
    const updatedInvoice = await finalizeAcceptedDelivery(
      invoice.workspaceId,
      invoice.id,
      delivery.id,
      delivery.acceptedAt
    );
    res.json({
      invoice: updatedInvoice,
      deliveryStatus: "ACCEPTED",
      providerMessageId: delivery.providerMessageId,
      message: `This invoice email was already accepted by Resend for ${invoice.client.email}.`
    });
    return true;
  }
  if (delivery.status === "FAILED") {
    res.status(422).json({
      deliveryStatus: "FAILED",
      retryWithNewKey: true,
      message: delivery.errorMessage || "Resend rejected this invoice email. Start a new send after resolving the error."
    });
    return true;
  }
  return false;
}

export async function reserveInvoiceEmailAttempt(
  workspaceId: string,
  invoiceId: string,
  idempotencyKey: string
) {
  return prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

    const existing = await transaction.invoiceEmailDeliveryAttempt.findUnique({
      where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } }
    });
    if (existing) return { kind: "existing" as const, delivery: existing };

    const active = await transaction.invoiceEmailDeliveryAttempt.findUnique({
      where: { activeInvoiceId: invoiceId }
    });
    if (active) return { kind: "active" as const, delivery: active };

    const now = new Date();
    const cutoff = new Date(now.getTime() - invoiceEmailWindowMs);
    const where = { workspaceId, createdAt: { gte: cutoff } };
    const count = await transaction.invoiceEmailDeliveryAttempt.count({ where });
    if (count >= invoiceEmailLimit) {
      const oldest = await transaction.invoiceEmailDeliveryAttempt.findFirst({
        where,
        orderBy: { createdAt: "asc" },
        select: { createdAt: true }
      });
      if (!oldest) throw new Error("Invoice email limit count has no matching attempts.");
      return {
        kind: "limited" as const,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((oldest.createdAt.getTime() + invoiceEmailWindowMs - now.getTime()) / 1000)
        )
      };
    }

    const delivery = await transaction.invoiceEmailDeliveryAttempt.create({
      data: {
        workspaceId,
        invoiceId,
        activeInvoiceId: invoiceId,
        idempotencyKey
      }
    });
    return { kind: "reserved" as const, delivery };
  });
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
  const parsedKey = z.string().uuid().safeParse(req.get("Idempotency-Key"));
  if (!parsedKey.success) {
    return res.status(400).json({ message: "A UUID Idempotency-Key header is required for invoice email delivery." });
  }

  const invoice = await prisma.invoice.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId },
    include: { client: true, workspace: true }
  });
  if (!invoice) return res.status(404).json({ message: "Invoice not found" });

  const attemptWhere = {
    workspaceId_idempotencyKey: {
      workspaceId: req.auth!.workspaceId,
      idempotencyKey: parsedKey.data
    }
  };
  let delivery = await prisma.invoiceEmailDeliveryAttempt.findUnique({ where: attemptWhere });
  if (delivery && delivery.invoiceId !== invoice.id) {
    return res.status(409).json({ message: "This Idempotency-Key was already used for a different invoice." });
  }
  if (delivery && await respondForExistingDelivery(res, invoice, delivery)) {
    return;
  }

  if (invoice.status === "PAID" || invoice.status === "VOID") {
    return res.status(409).json({ message: "Paid or void invoices cannot be sent." });
  }
  if (env.emailProvider !== "resend" || !env.resendApiKey) {
    return res.status(503).json({ message: "Email delivery is not configured. Set EMAIL_PROVIDER=resend and configure RESEND_API_KEY in the backend environment." });
  }

  if (!delivery) {
    const reservation = await reserveInvoiceEmailAttempt(
      invoice.workspaceId,
      invoice.id,
      parsedKey.data
    );
    if (reservation.kind === "limited") {
      res.setHeader("Retry-After", String(reservation.retryAfterSeconds));
      return res.status(429).json({
        message: "This workspace has reached its invoice email send limit. Try again after the limit resets."
      });
    }
    if (reservation.kind === "active") {
      return res.status(409).json({
        deliveryStatus: reservation.delivery.status,
        retryWithSameKey: true,
        retryKey: reservation.delivery.idempotencyKey,
        message: "A previous invoice email has an unresolved outcome. Retry that same send request instead of starting another."
      });
    }
    delivery = reservation.delivery;
    if (delivery.invoiceId !== invoice.id) {
      return res.status(409).json({ message: "This Idempotency-Key was already used for a different invoice." });
    }
    if (await respondForExistingDelivery(res, invoice, delivery)) return;
  }

  const now = new Date();
  if (delivery.status === "PROCESSING" && delivery.leaseExpiresAt && delivery.leaseExpiresAt > now) {
    return res.status(202).json({
      deliveryStatus: "PROCESSING",
      message: "This invoice email is still being processed. Retry this same send request shortly."
    });
  }
  if (delivery.status === "PROCESSING") {
    await prisma.invoiceEmailDeliveryAttempt.updateMany({
      where: {
        id: delivery.id,
        status: "PROCESSING",
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }]
      },
      data: {
        status: "UNCERTAIN",
        leaseExpiresAt: null,
        errorMessage: "The prior request ended before its outcome was recorded."
      }
    });
    delivery = await prisma.invoiceEmailDeliveryAttempt.findUnique({ where: { id: delivery.id } });
    if (!delivery) throw new Error("Invoice email delivery attempt disappeared.");
  }

  if (delivery.status === "UNCERTAIN" && delivery.providerAttemptedAt) {
    const retryDeadline = delivery.providerAttemptedAt.getTime() + resendSafeRetryWindowMs;
    if (now.getTime() >= retryDeadline) {
      return res.status(409).json({
        deliveryStatus: "UNCERTAIN",
        message: "Resend's safe idempotency retry window has passed. Check Resend activity before asking support to resolve this attempt."
      });
    }
  }

  const pdf = await renderInvoicePdf(invoice);
  const { payload, requestHash } = prepareInvoiceEmail({
    from: env.emailFrom,
    to: invoice.client.email,
    invoiceNumber: invoice.number,
    workspaceName: invoice.workspace.name,
    pdf
  });
  if (delivery.requestHash && delivery.requestHash !== requestHash) {
    return res.status(409).json({
      deliveryStatus: "UNCERTAIN",
      message: "Invoice details changed after this send started. Retry is blocked to avoid sending different content with the same idempotency key."
    });
  }

  const claimed = await prisma.invoiceEmailDeliveryAttempt.updateMany({
    where: {
      id: delivery.id,
      status: delivery.status,
      requestHash: delivery.requestHash
    },
    data: {
      status: "PROCESSING",
      requestHash,
      providerAttemptedAt: delivery.providerAttemptedAt ?? now,
      leaseExpiresAt: new Date(now.getTime() + deliveryLeaseMs),
      errorMessage: null
    }
  });
  if (claimed.count !== 1) {
    const latest = await prisma.invoiceEmailDeliveryAttempt.findUnique({ where: { id: delivery.id } });
    if (latest?.status === "ACCEPTED" && latest.acceptedAt && latest.providerMessageId) {
      const updatedInvoice = await finalizeAcceptedDelivery(
        invoice.workspaceId,
        invoice.id,
        latest.id,
        latest.acceptedAt
      );
      return res.json({
        invoice: updatedInvoice,
        deliveryStatus: "ACCEPTED",
        providerMessageId: latest.providerMessageId,
        message: `This invoice email was already accepted by Resend for ${invoice.client.email}.`
      });
    }
    return res.status(202).json({
      deliveryStatus: latest?.status ?? "PROCESSING",
      message: "This invoice email is already being processed. Retry the same send request shortly."
    });
  }

  let providerMessageId: string;
  try {
    providerMessageId = await deliverInvoiceEmail({
      apiKey: env.resendApiKey,
      idempotencyKey: delivery.id,
      payload
    });
  } catch (error) {
    if (error instanceof InvoiceEmailError) {
      await prisma.invoiceEmailDeliveryAttempt.updateMany({
        where: { id: delivery.id, status: "PROCESSING" },
        data: {
          status: error.retryable ? "UNCERTAIN" : "FAILED",
          ...(error.retryable ? {} : { activeInvoiceId: null }),
          leaseExpiresAt: null,
          errorMessage: error.message
        }
      });
      const latest = await prisma.invoiceEmailDeliveryAttempt.findUnique({ where: { id: delivery.id } });
      if (latest?.status === "ACCEPTED" && latest.acceptedAt && latest.providerMessageId) {
        const updatedInvoice = await finalizeAcceptedDelivery(
          invoice.workspaceId,
          invoice.id,
          latest.id,
          latest.acceptedAt
        );
        return res.json({
          invoice: updatedInvoice,
          deliveryStatus: "ACCEPTED",
          providerMessageId: latest.providerMessageId,
          message: `This invoice email was already accepted by Resend for ${invoice.client.email}.`
        });
      }
      return res.status(error.retryable ? 502 : 422).json({
        deliveryStatus: latest?.status ?? (error.retryable ? "UNCERTAIN" : "FAILED"),
        retryWithNewKey: !error.retryable,
        message: error.message
      });
    }
    throw error;
  }

  const acceptedAt = new Date();
  await prisma.invoiceEmailDeliveryAttempt.update({
    where: { id: delivery.id },
    data: {
      status: "ACCEPTED",
      providerMessageId,
      acceptedAt,
      leaseExpiresAt: null,
      errorMessage: null
    }
  });
  const updatedInvoice = await finalizeAcceptedDelivery(
    invoice.workspaceId,
    invoice.id,
    delivery.id,
    acceptedAt
  );
  res.json({
    invoice: updatedInvoice,
    deliveryStatus: "ACCEPTED",
    providerMessageId,
    message: `Invoice emailed to ${invoice.client.email}.`
  });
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
