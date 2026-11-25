import { SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export interface Entitlements {
  planKey: string;
  status: SubscriptionStatus;
  invoiceLimit: number | null;
  features: {
    analytics: boolean;
    customBranding: boolean;
    multipleUsers: boolean;
    teamManagement: boolean;
    advancedAnalytics: boolean;
  };
}

const FREE_ENTITLEMENTS: Entitlements = {
  planKey: "FREE",
  status: SubscriptionStatus.ACTIVE,
  invoiceLimit: 5,
  features: {
    analytics: false,
    customBranding: false,
    multipleUsers: false,
    teamManagement: false,
    advancedAnalytics: false
  }
};

export async function getWorkspaceEntitlements(workspaceId: string): Promise<Entitlements> {
  const subscription = await prisma.subscription.findUnique({
    where: { workspaceId },
    include: { plan: true }
  });

  if (!subscription) return FREE_ENTITLEMENTS;
  if (subscription.status !== SubscriptionStatus.ACTIVE && subscription.status !== SubscriptionStatus.TRIALING) {
    return { ...FREE_ENTITLEMENTS, status: subscription.status };
  }

  const features = (subscription.plan.features as Record<string, unknown>) ?? {};
  return {
    planKey: subscription.plan.key,
    status: subscription.status,
    invoiceLimit: subscription.plan.invoiceLimit,
    features: {
      analytics: Boolean(features.analytics),
      customBranding: Boolean(features.customBranding),
      multipleUsers: Boolean(features.multipleUsers),
      teamManagement: Boolean(features.teamManagement),
      advancedAnalytics: Boolean(features.advancedAnalytics)
    }
  };
}
