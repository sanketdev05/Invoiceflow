import { Router } from "express";
import { InvoiceStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth, AuthedRequest } from "../middleware/auth.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";
import { currencyCodeSchema } from "../utils/validation.js";
import { getInvoiceUsagePeriod } from "../services/invoiceUsageService.js";

function overdueWhere(workspaceId: string, now: Date) {
  return {
    workspaceId,
    OR: [
      { status: InvoiceStatus.OVERDUE },
      {
        status: InvoiceStatus.SENT,
        dueDate: { lt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) }
      }
    ]
  };
}

const router = Router();

router.get("/", requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const workspaceId = req.auth!.workspaceId;
  const requestedCurrency = currencyCodeSchema.optional().parse(req.query.currency)?.toLowerCase();
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const nextMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const chartStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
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

  const [revenue, outstanding, overdueCount, revenueRows, recentInvoices, clientCount, totalInvoiceCount, entitlements, subscription] = await Promise.all([
    prisma.invoice.aggregate({
      where: {
        workspaceId,
        currency: { equals: currency, mode: "insensitive" },
        status: "PAID",
        paidAt: { gte: monthStart, lt: nextMonthStart }
      },
      _sum: { amountCents: true }
    }),
    prisma.invoice.aggregate({
      where: {
        workspaceId,
        currency: { equals: currency, mode: "insensitive" },
        status: { in: ["SENT", "OVERDUE"] }
      },
      _sum: { amountCents: true }
    }),
    prisma.invoice.count({ where: overdueWhere(workspaceId, now) }),
    prisma.$queryRaw<Array<{ month: string; revenueCents: number }>>`
      SELECT
        to_char(date_trunc('month', "paidAt"), 'YYYY-MM') AS month,
        SUM("amountCents")::double precision AS "revenueCents"
      FROM "Invoice"
      WHERE "workspaceId" = ${workspaceId}
        AND lower("currency") = ${currency}
        AND "status" = 'PAID'
        AND "paidAt" >= ${chartStart}
        AND "paidAt" < ${nextMonthStart}
      GROUP BY date_trunc('month', "paidAt")
      ORDER BY date_trunc('month', "paidAt")
    `,
    prisma.invoice.findMany({
      where: { workspaceId },
      include: { client: true },
      orderBy: { createdAt: "desc" },
      take: 5
    }),
    prisma.client.count({ where: { workspaceId } }),
    prisma.invoice.count({ where: { workspaceId } }),
    getWorkspaceEntitlements(workspaceId),
    prisma.subscription.findUnique({
      where: { workspaceId },
      select: { gracePeriodEndsAt: true, currentPeriodStart: true, currentPeriodEnd: true }
    })
  ]);
  const usagePeriod = getInvoiceUsagePeriod(entitlements.planKey, subscription, now);
  const invoicesIssued = await prisma.invoice.count({
    where: {
      workspaceId,
      issuedAt: { gte: usagePeriod.periodStart, lt: usagePeriod.periodEnd }
    }
  });

  const monthlyRevenue = Array.from({ length: 12 }, (_, index) => {
    const monthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index, 1));
    const month = monthDate.toISOString().slice(0, 7);
    return {
      month,
      revenueCents: revenueRows.find((row) => row.month === month)?.revenueCents ?? 0
    };
  });

  res.json({
    currencies,
    clientCount,
    plan: {
      planKey: entitlements.planKey,
      status: entitlements.status,
      invoiceLimit: entitlements.invoiceLimit,
      totalInvoiceCount,
      invoicesInPeriod: invoicesIssued,
      periodStart: usagePeriod.periodStart,
      periodEnd: usagePeriod.periodEnd,
      gracePeriodEndsAt: subscription?.gracePeriodEndsAt ?? null
    },
    summary: {
      month: monthStart.toISOString().slice(0, 7),
      currency,
      revenueReceivedCents: revenue._sum.amountCents ?? 0,
      outstandingCents: outstanding._sum.amountCents ?? 0,
      invoicesIssued,
      overdueCount
    },
    monthlyRevenue,
    recentInvoices
  });
}));

export default router;
