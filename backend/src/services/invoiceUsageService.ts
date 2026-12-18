import { prisma } from "../lib/prisma.js";
import { getWorkspaceEntitlements } from "./entitlementService.js";

export function getInvoiceUsagePeriod(
  planKey: string,
  subscription: { currentPeriodStart: Date | null; currentPeriodEnd: Date | null } | null,
  now = new Date()
) {
  if (
    planKey !== "FREE"
    && subscription?.currentPeriodStart
    && subscription.currentPeriodEnd
  ) {
    return {
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd
    };
  }
  return {
    periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    periodEnd: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  };
}

export async function getInvoiceUsage(
  workspaceId: string
) {
  const [entitlements, subscription] = await Promise.all([
    getWorkspaceEntitlements(workspaceId),
    prisma.subscription.findUnique({
    where: { workspaceId },
    select: { currentPeriodStart: true, currentPeriodEnd: true }
    })
  ]);
  const { periodStart, periodEnd } = getInvoiceUsagePeriod(
    entitlements.planKey,
    subscription
  );
  const invoicesInPeriod = await prisma.invoice.count({
    where: { workspaceId, issuedAt: { gte: periodStart, lt: periodEnd } }
  });
  return {
    planKey: entitlements.planKey,
    status: entitlements.status,
    invoiceLimit: entitlements.invoiceLimit,
    invoicesInPeriod,
    periodStart,
    periodEnd
  };
}
