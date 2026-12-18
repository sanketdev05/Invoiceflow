import { BillingProvider, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { cancelPastDueSubscription } from "../services/subscriptionService.js";
import { logger } from "../utils/logger.js";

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
  const outcomes = await Promise.allSettled(
    due.map(async (sub) => {
      const canceled = await cancelPastDueSubscription(
        sub.workspaceId,
        sub.id,
        sub.providerSubscriptionId
      );
      return { subscriptionId: sub.id, canceled };
    })
  );
  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled" && outcome.value.canceled) {
      results.push(outcome.value.subscriptionId);
    } else if (outcome.status === "rejected") {
      logger.error("grace_period_subscription_failed", {
        error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
      });
    }
  }

  return { enforced: results.length, subscriptionIds: results };
}

export function startGracePeriodJob(intervalMs = 60_000) {
  const activeRuns = new Set<Promise<void>>();
  const timer = setInterval(() => {
    if (activeRuns.size > 0) return;
    let run: Promise<void>;
    run = enforceGracePeriods()
      .then(() => undefined)
      .catch((err) => logger.error("grace_period_job_failed", { error: err instanceof Error ? err.message : String(err) }))
      .finally(() => activeRuns.delete(run));
    activeRuns.add(run);
  }, intervalMs);
  timer.unref?.();
  return {
    async stop() {
      clearInterval(timer);
      await Promise.all(activeRuns);
    }
  };
}
