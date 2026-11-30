import { BillingProvider, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { cancelPastDueSubscription } from "../services/subscriptionService.js";

export async function enforceGracePeriods() {
  const now = new Date();
  const due = await prisma.subscription.findMany({
    where: {
      status: SubscriptionStatus.PAST_DUE,
      provider: BillingProvider.STRIPE,
      gracePeriodEndsAt: { lte: now }
    },
    select: { id: true, workspaceId: true, providerSubscriptionId: true }
  });

  const results = [];
  for (const sub of due) {
    const canceled = await cancelPastDueSubscription(
      sub.workspaceId,
      sub.id,
      sub.providerSubscriptionId
    );
    if (canceled) results.push(sub.id);
  }

  return { enforced: results.length, subscriptionIds: results };
}

export function startGracePeriodJob(intervalMs = 60_000) {
  const timer = setInterval(() => {
    enforceGracePeriods().catch((err) => console.error("Grace period job failed", err));
  }, intervalMs);
  timer.unref?.();
  return timer;
}
