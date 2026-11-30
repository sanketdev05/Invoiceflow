import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { requireFeature } from "../middleware/requireFeature.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { currencyCodeSchema } from "../utils/validation.js";

const router = Router();

router.get("/summary", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const requestedCurrency = currencyCodeSchema.optional().parse(req.query.currency)?.toLowerCase();
  const entitlements = await getWorkspaceEntitlements(req.auth!.workspaceId);
  if (!entitlements.features.analytics) {
    return res.status(403).json({ message: "Analytics is available on Pro and Business plans.", planKey: entitlements.planKey, locked: true });
  }

  const invoices = await prisma.invoice.findMany({ where: { workspaceId: req.auth!.workspaceId } });
  const currencies = Array.from(new Set(invoices.map((invoice) => invoice.currency.toLowerCase()))).sort();
  if (requestedCurrency && !currencies.includes(requestedCurrency)) {
    return res.status(400).json({ message: "Currency is not available in this workspace" });
  }
  const currency = requestedCurrency ?? (currencies.includes("usd") ? "usd" : currencies[0] ?? "usd");
  const currencyInvoices = invoices.filter((invoice) => invoice.currency.toLowerCase() === currency);
  const totalRevenueCents = currencyInvoices.filter((i) => i.status === "PAID").reduce((sum, i) => sum + i.amountCents, 0);
  const outstandingCents = currencyInvoices.filter((i) => i.status === "SENT" || i.status === "OVERDUE").reduce((sum, i) => sum + i.amountCents, 0);
  const paidCount = invoices.filter((i) => i.status === "PAID").length;

  res.json({
    currencies,
    summary: {
      totalRevenueCents,
      outstandingCents,
      paidCount,
      invoiceCount: invoices.length,
      currency
    },
    advanced: entitlements.features.advancedAnalytics ? {
      byStatus: invoices.reduce<Record<string, number>>((acc, i) => { acc[i.status] = (acc[i.status] ?? 0) + 1; return acc; }, {})
    } : null
  });
}));

function escapeCsv(value: string | number) {
  const str = String(value);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

router.get("/export", requireAuth, requireFeature("analytics"), asyncHandler(async (req: AuthedRequest, res) => {
  const invoices = await prisma.invoice.findMany({ where: { workspaceId: req.auth!.workspaceId }, include: { client: true } });
  const header = "invoice_number,client,email,amount_cents,currency,status,issued_at";
  const rows = invoices.map((i) => [i.number, i.client.name, i.client.email, i.amountCents, i.currency, i.status, i.issuedAt.toISOString()].map(escapeCsv).join(","));
  const csv = [header, ...rows].join("\n");
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=invoiceflow-report.csv");
  res.send(csv);
}));

export default router;
