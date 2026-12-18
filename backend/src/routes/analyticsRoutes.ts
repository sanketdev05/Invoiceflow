import { Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { requireFeature } from "../middleware/requireFeature.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { currencyCodeSchema } from "../utils/validation.js";
import { setDownloadCacheHeaders } from "../middleware/security.js";

const router = Router();

router.get("/summary", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const requestedCurrency = currencyCodeSchema.optional().parse(req.query.currency)?.toLowerCase();
  const entitlements = await getWorkspaceEntitlements(req.auth!.workspaceId);
  if (!entitlements.features.analytics) {
    return res.status(403).json({ message: "Analytics is available on Pro and Business plans.", planKey: entitlements.planKey, locked: true });
  }

  const workspaceId = req.auth!.workspaceId;
  const currencyRows = await prisma.invoice.findMany({
    where: { workspaceId },
    distinct: ["currency"],
    select: { currency: true },
    orderBy: { currency: "asc" }
  });
  const currencies = currencyRows.map(({ currency }) => currency.toLowerCase());
  if (requestedCurrency && !currencies.includes(requestedCurrency)) {
    return res.status(400).json({ message: "Currency is not available in this workspace" });
  }
  const currency = requestedCurrency ?? (currencies.includes("usd") ? "usd" : currencies[0] ?? "usd");
  const selectedCurrency = { equals: currency, mode: "insensitive" as const };
  const [revenue, outstanding, paidCount, invoiceCount, statusGroups] = await Promise.all([
    prisma.invoice.aggregate({
      where: { workspaceId, currency: selectedCurrency, status: "PAID" },
      _sum: { amountCents: true }
    }),
    prisma.invoice.aggregate({
      where: { workspaceId, currency: selectedCurrency, status: { in: ["SENT", "OVERDUE"] } },
      _sum: { amountCents: true }
    }),
    prisma.invoice.count({ where: { workspaceId, status: "PAID" } }),
    prisma.invoice.count({ where: { workspaceId } }),
    entitlements.features.advancedAnalytics
      ? prisma.invoice.groupBy({ by: ["status"], where: { workspaceId }, _count: { _all: true } })
      : Promise.resolve([])
  ]);

  res.json({
    currencies,
    summary: {
      totalRevenueCents: revenue._sum.amountCents ?? 0,
      outstandingCents: outstanding._sum.amountCents ?? 0,
      paidCount,
      invoiceCount,
      currency
    },
    advanced: entitlements.features.advancedAnalytics ? {
      byStatus: Object.fromEntries(statusGroups.map(({ status, _count }) => [status, _count._all]))
    } : null
  });
}));

export function escapeCsv(value: string | number) {
  let str = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const exportBatchSize = 500;
const exportHeader = "invoice_number,client,email,amount_cents,currency,status,issued_at";

async function* invoiceCsvRows(workspaceId: string): AsyncGenerator<string> {
  let cursor: { id: string } | undefined;
  while (true) {
    const invoices = await prisma.invoice.findMany({
      where: { workspaceId },
      select: {
        id: true,
        number: true,
        amountCents: true,
        currency: true,
        status: true,
        issuedAt: true,
        client: { select: { name: true, email: true } }
      },
      orderBy: { id: "asc" },
      take: exportBatchSize,
      ...(cursor ? { cursor, skip: 1 } : {})
    });
    if (!invoices.length) return;
    for (const invoice of invoices) {
      const row = [
        invoice.number,
        invoice.client.name,
        invoice.client.email,
        invoice.amountCents,
        invoice.currency,
        invoice.status,
        invoice.issuedAt.toISOString()
      ].map(escapeCsv).join(",");
      yield `${row}\n`;
    }
    if (invoices.length < exportBatchSize) return;
    const lastInvoice = invoices[invoices.length - 1];
    if (!lastInvoice) return;
    cursor = { id: lastInvoice.id };
  }
}

router.get("/export", requireAuth, requireFeature("analytics"), asyncHandler(async (req: AuthedRequest, res) => {
  setDownloadCacheHeaders(res);
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=invoiceflow-report.csv");
  const rows = async function* () {
    yield `${exportHeader}\n`;
    yield* invoiceCsvRows(req.auth!.workspaceId);
  };
  await pipeline(Readable.from(rows()), res);
}));

export default router;
