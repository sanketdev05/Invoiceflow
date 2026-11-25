import { NotificationType, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { createNotification } from "../services/notificationService.js";

export async function enforceGracePeriods() {
  const now = new Date();
  const due = await prisma.subscription.findMany({
    where: {
      status: SubscriptionStatus.PAST_DUE,
      gracePeriodEndsAt: { lte: now }
    },
    include: { workspace: { include: { owner: true } } }
  });

  const freePlan = await prisma.plan.findUnique({ where: { key: "FREE" } });
  if (!freePlan) throw new Error("FREE plan not seeded");

  const results = [];
  for (const sub of due) {
    const updated = await prisma.subscription.update({
      where: { id: sub.id },
      data: {
        planId: freePlan.id,
        status: SubscriptionStatus.CANCELED,
        canceledAt: now,
        gracePeriodEndsAt: null,
        cancelAtPeriodEnd: false
      }
    });
    await createNotification({
      userId: sub.workspace.owner.id,
      type: NotificationType.SUBSCRIPTION_CANCELED,
      title: "Subscription canceled after grace period",
      message: "Your grace period ended and the subscription was canceled. Your account is now on the Free plan.",
      metadata: { subscriptionId: sub.id, enforcedAt: now.toISOString() }
    });
    results.push(updated.id);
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
